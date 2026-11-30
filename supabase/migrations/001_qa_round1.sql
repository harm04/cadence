-- =====================================================================
-- Cadence QA round 1: database changes for an existing project.
-- Run once in the Supabase SQL editor (Run as: postgres) AFTER deploying
-- the new app code. Safe to run more than once.
-- A new project does not need this file: schema.sql and policies.sql
-- already contain everything below.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Missing indexes (item 14)
-- ---------------------------------------------------------------------
-- Foreign keys used in joins and deletes (QA round 1, item 14).
create index if not exists activity_log_actor_idx on public.activity_log (actor_id);
create index if not exists app_settings_updated_by_idx on public.app_settings (updated_by);
create index if not exists blockers_created_by_idx on public.blockers (created_by);
create index if not exists blockers_owner_idx on public.blockers (owner_id);
create index if not exists chat_channels_created_by_idx on public.chat_channels (created_by);
create index if not exists chat_messages_sender_idx on public.chat_messages (sender_id);
create index if not exists client_reports_uploaded_by_idx on public.client_reports (uploaded_by);
create index if not exists evidence_links_added_by_idx on public.evidence_links (added_by);
create index if not exists member_tasks_client_idx on public.member_tasks (client_id);
create index if not exists tracker_entries_admin_approved_by_idx on public.tracker_entries (admin_approved_by);
create index if not exists tracker_entries_lead_approved_by_idx on public.tracker_entries (lead_approved_by);
create index if not exists tracker_entries_updated_by_idx on public.tracker_entries (updated_by);
create index if not exists weekly_link_weeks_created_by_idx on public.weekly_link_weeks (created_by);
create index if not exists weekly_links_updated_by_idx on public.weekly_links (updated_by);
create index if not exists weekly_messages_generated_by_idx on public.weekly_messages (generated_by);
create index if not exists clients_archived_idx on public.clients (archived_at);
create index if not exists tasks_master_archived_idx on public.tasks_master (archived_at);

-- ---------------------------------------------------------------------
-- 2. New and updated functions
-- ---------------------------------------------------------------------
create or replace function public.entry_ref(p_entry_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'clientId', e.client_id, 'taskId', e.task_id,
    'ownerIds', coalesce((select jsonb_agg(o.user_id) from public.task_owners o where o.task_id = e.task_id), '[]'::jsonb))
  from public.tracker_entries e
  where e.id = p_entry_id
$$;

-- Approval messages name roles, not people (QA rules).
create or replace function public.enforce_tracker_approvals()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.my_profile_id();
begin
  if new.lead_approval is distinct from old.lead_approval then
    new.lead_approved_by := case when new.lead_approval is null then null else v_me end;
  end if;

  if new.admin_approval is distinct from old.admin_approval then
    if new.admin_approval = 'Approved' then
      if coalesce(new.lead_approval::text, '') <> 'Approved' and not public.task_skips_lead_approval(new.task_id) then
        raise exception 'Admin approval needs Lead approval first. Ask a Lead or Admin to approve it.'
          using errcode = 'check_violation';
      end if;
      new.status := 'Done';
    end if;
    new.admin_approved_by := case when new.admin_approval is null then null else v_me end;
  end if;

  if v_me is not null then
    new.updated_by := v_me;
  end if;
  return new;
end
$$;

create or replace function public.enforce_member_task_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_owner_is_admin boolean;
begin
  if tg_op = 'INSERT' then
    if not public.is_admin() and not public.is_backend() then
      new.lead_approval := null;
      new.admin_approval := null;
    end if;
    return new;
  end if;

  if (new.lead_approval is distinct from old.lead_approval)
     and not public.is_admin() and not public.is_backend()
     and coalesce(current_setting('cadence.via_rpc', true), '') <> 'on' then
    raise exception 'Only a lead or an Admin can change lead approval.' using errcode = 'insufficient_privilege';
  end if;

  if (new.admin_approval is distinct from old.admin_approval) then
    if not public.is_admin() and not public.is_backend() then
      raise exception 'Only an Admin can change Admin approval.' using errcode = 'insufficient_privilege';
    end if;
    if new.admin_approval = 'Approved' then
      select p.role = 'admin' into v_owner_is_admin from public.users_profile p where p.id = new.owner_id;
      if coalesce(new.lead_approval::text, '') <> 'Approved' and not coalesce(v_owner_is_admin, false) then
        raise exception 'Admin approval needs Lead approval first. Ask a Lead or Admin to approve it.'
          using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end
$$;

create or replace function public.set_lead_approval(p_entry_id uuid, p_value public.lead_approval)
returns public.tracker_entries language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.tracker_entries;
begin
  select * into v_entry from public.tracker_entries where id = p_entry_id;
  if not found then
    raise exception 'Tracker entry not found.' using errcode = 'no_data_found';
  end if;
  if not (public.is_admin() or (public.is_lead() and public.is_assigned(v_entry.client_id))) then
    raise exception 'Only a Lead assigned to this client, or an Admin, can set Lead approval.'
      using errcode = 'insufficient_privilege';
  end if;
  update public.tracker_entries set lead_approval = p_value where id = p_entry_id returning * into v_entry;
  return v_entry;
end
$$;

create or replace function public.set_member_task_lead_approval(p_task_id uuid, p_value public.lead_approval)
returns public.member_tasks language plpgsql security definer set search_path = '' as $$
declare
  v_task public.member_tasks;
begin
  select * into v_task from public.member_tasks where id = p_task_id;
  if not found then
    raise exception 'Task not found.' using errcode = 'no_data_found';
  end if;
  if not (public.is_admin()
          or (public.is_lead() and (v_task.client_id is null or public.is_assigned(v_task.client_id)))) then
    raise exception 'Only a Lead assigned to this client, or an Admin, can set Lead approval.'
      using errcode = 'insufficient_privilege';
  end if;
  perform set_config('cadence.via_rpc', 'on', true);
  update public.member_tasks set lead_approval = p_value where id = p_task_id returning * into v_task;
  perform set_config('cadence.via_rpc', '', true);
  return v_task;
end
$$;

create or replace function public.admin_reveal_password(p_user_id uuid, p_key text, p_reason text default 'reveal')
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_cipher bytea;
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can see passwords.' using errcode = 'insufficient_privilege';
  end if;
  if p_reason not in ('reveal', 'copy') then
    raise exception 'Unknown reason.' using errcode = 'invalid_parameter_value';
  end if;
  select password_display_encrypted_for_admin_handoff into v_cipher from public.users_profile where id = p_user_id;
  insert into public.activity_log (actor_id, entity_type, entity_id, action, message)
  values (public.my_profile_id(), 'users_profile', p_user_id::text, 'password_' || p_reason, null);
  if v_cipher is null then
    return null;
  end if;
  begin
    return extensions.pgp_sym_decrypt(v_cipher, p_key);
  exception when others then
    -- Saved under a different PASSWORD_DISPLAY_KEY (for example a seed run
    -- with another key). The sign-in password still works; reset to fix.
    raise exception 'This password was saved with a different display key, so it cannot be shown. Use Reset to set a new one.'
      using errcode = 'P0001';
  end;
end
$$;

-- Chat edits change the text only (item 32).
create or replace function public.guard_chat_message_edit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- An edit (QA item 32) may change the text only. Where it was sent, by whom,
  -- when, and what was attached stay as they were; the edit is stamped.
  if public.is_backend() then
    return new;
  end if;
  new.channel_id := old.channel_id;
  new.sender_id := old.sender_id;
  new.created_at := old.created_at;
  new.attachments := old.attachments;
  new.shared_entities := old.shared_entities;
  new.shared_entity_type := old.shared_entity_type;
  new.shared_entity_id := old.shared_entity_id;
  if new.body is distinct from old.body then
    new.edited_at := now();
  else
    new.edited_at := old.edited_at;
  end if;
  return new;
end
$$;

drop trigger if exists chat_messages_edit_guard on public.chat_messages;
create trigger chat_messages_edit_guard before update on public.chat_messages
for each row execute function public.guard_chat_message_edit();

create or replace function public.create_chat_group(p_name text, p_member_ids uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.my_profile_id();
  v_slug text := trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'));
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in to create a group.' using errcode = 'insufficient_privilege';
  end if;
  if length(v_slug) < 2 or length(v_slug) > 40 then
    raise exception 'Use a group name between 2 and 40 letters or numbers.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.chat_channels where name = v_slug) then
    raise exception 'There is already a #% channel. Pick another name.', v_slug using errcode = 'unique_violation';
  end if;
  insert into public.chat_channels (name, is_dm, is_group, created_by)
  values (v_slug, false, true, v_me) returning id into v_id;
  insert into public.chat_members (channel_id, user_id)
  select v_id, p.id from public.users_profile p
   where p.is_active and (p.id = v_me or p.id = any (coalesce(p_member_ids, '{}')))
  on conflict do nothing;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------
-- 3. Policies
-- ---------------------------------------------------------------------
-- Delete report (item 33): Admin or Lead, row and stored PDF.
drop policy if exists client_reports_delete on public.client_reports;
create policy client_reports_delete on public.client_reports
  for delete to authenticated using (public.is_admin() or public.is_lead());
drop policy if exists "client-reports admin delete" on storage.objects;
create policy "client-reports admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'client-reports' and (public.is_admin() or public.is_lead()));

-- Edit own chat message (item 32): it must stay in a channel you belong to.
drop policy if exists chat_messages_update_own on public.chat_messages;
create policy chat_messages_update_own on public.chat_messages
  for update to authenticated
  using (sender_id = public.my_profile_id())
  with check (sender_id = public.my_profile_id() and public.is_chat_member(channel_id));

-- ---------------------------------------------------------------------
-- 4. Client names are unique, ignoring case, among active clients
--    (item 11). Skipped with a notice if duplicates already exist: rename
--    or archive them in Manage, then run this file again.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.clients where archived_at is null
    group by lower(btrim(name)) having count(*) > 1
  ) then
    raise notice 'Duplicate client names exist; unique index not created. Rename or archive them in Manage, then run this file again.';
  else
    create unique index if not exists clients_name_unique_idx
      on public.clients (lower(btrim(name))) where archived_at is null;
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 5. Function grants, applied last so every function above is covered
-- (QA round 1). Functions get EXECUTE for PUBLIC by default, and a
-- schema-level default privilege cannot take that away, so revoke it
-- explicitly here. anon never runs any of our functions.
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;
grant execute on all functions in schema public to authenticated, service_role;
-- Internal helpers and server-only functions: not callable through the API.
revoke execute on function public.log_mutation() from authenticated;
revoke execute on function public.create_entries_for_client() from authenticated;
revoke execute on function public.create_entries_for_task() from authenticated;
revoke execute on function public.recompute_dates_for_client() from authenticated;
revoke execute on function public.recompute_dates_for_task() from authenticated;
revoke execute on function public.guard_evidence_links() from authenticated;
revoke execute on function public.stamp_done_at() from authenticated;
revoke execute on function public.sync_portal_email() from authenticated;
revoke execute on function public.auth_user_id_by_email(text) from authenticated;
revoke execute on function public.portal_snapshot(uuid, date) from authenticated;
revoke execute on function public.job_due_counts(date) from authenticated;
revoke execute on function public.job_weekend_carry(date, date) from authenticated;
-- Admins set the display copy of a password with their own session; the
-- function checks is_admin() itself (security definer).
grant execute on function public.admin_set_password_display(uuid, text, text) to authenticated;


commit;
