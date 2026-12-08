-- =====================================================================
-- Cadence by Pixelizt: Row Level Security (spec sections 4, 5.2, 5.4)
-- Run after schema.sql. Server code checks the same rules through
-- lib/auth/permissions.ts; these policies are the database half.
-- Staff = an active users_profile row. Client portal users are also
-- "authenticated" in Supabase, so every staff policy calls is_staff().
-- =====================================================================

-- ---------------------------------------------------------------------
-- Grants: anon gets nothing, authenticated goes through RLS.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon, public;

grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to authenticated, service_role;

-- The encrypted password copy is not readable or writable by any API user.
revoke select, insert, update on public.users_profile from authenticated;
grant select (id, name, short_name, role, function, work_email, is_lead, can_edit_weekly_links,
              weekly_tab, chat_sound, avatar_color, sort_order, is_active, created_at, updated_at)
  on public.users_profile to authenticated;
grant insert (id, name, short_name, role, function, work_email, is_lead, can_edit_weekly_links,
              weekly_tab, chat_sound, avatar_color, sort_order, is_active)
  on public.users_profile to authenticated;
grant update (name, short_name, role, function, work_email, is_lead, can_edit_weekly_links,
              weekly_tab, chat_sound, avatar_color, sort_order, is_active)
  on public.users_profile to authenticated;

-- app_settings holds encrypted secrets: service role only.
revoke all on public.app_settings from authenticated;

-- Password helpers are called from Server Actions with the Admin's session
-- (both check is_admin() inside). Internal helpers stay private.
revoke execute on function public.log_mutation() from authenticated;
revoke execute on function public.create_entries_for_client() from authenticated;
revoke execute on function public.create_entries_for_task() from authenticated;
revoke execute on function public.recompute_dates_for_client() from authenticated;
revoke execute on function public.recompute_dates_for_task() from authenticated;
revoke execute on function public.guard_evidence_links() from authenticated;
revoke execute on function public.stamp_done_at() from authenticated;

-- ---------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'users_profile', 'clients', 'client_portal_users', 'client_assignments', 'tasks_master', 'task_owners',
    'tracker_entries', 'member_tasks', 'evidence_links', 'weekly_link_weeks', 'weekly_links',
    'client_reports', 'weekly_messages', 'chat_channels', 'chat_members', 'chat_messages',
    'activity_log', 'blockers', 'playbook_entries', 'app_settings', 'job_runs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- users_profile
-- ---------------------------------------------------------------------
create policy users_profile_select on public.users_profile
  for select to authenticated using (public.is_staff());
create policy users_profile_insert on public.users_profile
  for insert to authenticated with check (public.is_admin());
-- Members may update their own row; the guard trigger limits them to chat_sound.
create policy users_profile_update on public.users_profile
  for update to authenticated
  using (public.is_admin() or id = public.my_profile_id())
  with check (public.is_admin() or id = public.my_profile_id());
create policy users_profile_delete on public.users_profile
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- clients: staff read, Admin write, portal user reads own client
-- ---------------------------------------------------------------------
create policy clients_select_staff on public.clients
  for select to authenticated using (public.is_staff());
create policy clients_select_portal on public.clients
  for select to authenticated using (id = public.portal_client_id());
create policy clients_write on public.clients
  for insert to authenticated with check (public.is_admin());
create policy clients_update on public.clients
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy clients_delete on public.clients
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- client_portal_users: Admin manages; a portal user sees own row
-- ---------------------------------------------------------------------
create policy portal_users_admin on public.client_portal_users
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy portal_users_self on public.client_portal_users
  for select to authenticated using (auth_user_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- client_assignments, task_owners: staff read, Admin write
-- ---------------------------------------------------------------------
create policy client_assignments_select on public.client_assignments
  for select to authenticated using (public.is_staff());
create policy client_assignments_insert on public.client_assignments
  for insert to authenticated with check (public.is_admin());
create policy client_assignments_delete on public.client_assignments
  for delete to authenticated using (public.is_admin());

create policy task_owners_select on public.task_owners
  for select to authenticated using (public.is_staff());
create policy task_owners_insert on public.task_owners
  for insert to authenticated with check (public.is_admin());
create policy task_owners_delete on public.task_owners
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- tasks_master: staff read, Admin write, portal reads client-visible tasks
-- ---------------------------------------------------------------------
create policy tasks_master_select_staff on public.tasks_master
  for select to authenticated using (public.is_staff());
-- Client-visible is stored per client on tracker_entries, so a portal user
-- sees a task only when their own cell for it is client-visible.
-- Security definer helpers avoid policy recursion between the two tables.
create or replace function public.portal_can_see_task(p_task_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tracker_entries e
    join public.tasks_master t on t.id = e.task_id
    where e.task_id = p_task_id and e.client_id = public.portal_client_id()
      and e.client_visible and t.archived_at is null
  )
$$;

create or replace function public.task_is_active(p_task_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tasks_master t where t.id = p_task_id and t.archived_at is null)
$$;

grant execute on function public.portal_can_see_task(uuid), public.task_is_active(uuid) to authenticated, service_role;

create policy tasks_master_select_portal on public.tasks_master
  for select to authenticated
  using (public.portal_client_id() is not null and public.portal_can_see_task(id));
create policy tasks_master_insert on public.tasks_master
  for insert to authenticated with check (public.is_admin());
create policy tasks_master_update on public.tasks_master
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy tasks_master_delete on public.tasks_master
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- tracker_entries: staff read, Admin write. Leads use set_lead_approval().
-- Portal: own client, client-visible tasks, Done work up to today and
-- upcoming windows.
-- ---------------------------------------------------------------------
create policy tracker_entries_select_staff on public.tracker_entries
  for select to authenticated using (public.is_staff());
create policy tracker_entries_select_portal on public.tracker_entries
  for select to authenticated
  using (
    client_id = public.portal_client_id()
    and client_visible
    and public.task_is_active(task_id)
    and (
      (status = 'Done' and due_date <= public.today_ist())
      or (status is distinct from 'NA' and status is distinct from 'Done' and start_date > public.today_ist())
    )
  );
create policy tracker_entries_insert on public.tracker_entries
  for insert to authenticated with check (public.is_admin());
create policy tracker_entries_update on public.tracker_entries
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy tracker_entries_delete on public.tracker_entries
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- member_tasks: owner or Admin; leads read all (they approve every tab)
-- ---------------------------------------------------------------------
create policy member_tasks_select on public.member_tasks
  for select to authenticated
  using (public.is_admin() or public.is_lead() or owner_id = public.my_profile_id());
create policy member_tasks_insert on public.member_tasks
  for insert to authenticated
  with check (public.is_admin() or owner_id = public.my_profile_id());
create policy member_tasks_update on public.member_tasks
  for update to authenticated
  using (public.is_admin() or owner_id = public.my_profile_id())
  with check (public.is_admin() or owner_id = public.my_profile_id());
create policy member_tasks_delete on public.member_tasks
  for delete to authenticated
  using (public.is_admin() or owner_id = public.my_profile_id());

-- ---------------------------------------------------------------------
-- evidence_links: staff read. Insert/delete by Admin, or by the person who
-- added it when the entry is a task they own on a client assigned to them
-- (or their own member task).
-- ---------------------------------------------------------------------
create or replace function public.can_manage_evidence(p_entry_id uuid, p_member_task_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or (p_entry_id is not null and exists (
            select 1 from public.tracker_entries e
            where e.id = p_entry_id and public.owns_task(e.task_id) and public.is_assigned(e.client_id)))
      or (p_member_task_id is not null and exists (
            select 1 from public.member_tasks m
            where m.id = p_member_task_id and m.owner_id = public.my_profile_id()))
$$;

grant execute on function public.can_manage_evidence(uuid, uuid) to authenticated, service_role;

create policy evidence_links_select_staff on public.evidence_links
  for select to authenticated using (public.is_staff());
create policy evidence_links_select_portal on public.evidence_links
  for select to authenticated
  using (
    tracker_entry_id is not null and http_status = 200 and exists (
      select 1 from public.tracker_entries e
      join public.tasks_master t on t.id = e.task_id
      where e.id = tracker_entry_id and e.client_id = public.portal_client_id()
        and e.client_visible and t.archived_at is null and e.status = 'Done'
    )
  );
create policy evidence_links_insert on public.evidence_links
  for insert to authenticated
  with check (
    public.is_admin()
    or (added_by = public.my_profile_id() and public.can_manage_evidence(tracker_entry_id, member_task_id))
  );
create policy evidence_links_update on public.evidence_links
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy evidence_links_delete on public.evidence_links
  for delete to authenticated
  using (
    public.is_admin()
    or (added_by = public.my_profile_id() and public.can_manage_evidence(tracker_entry_id, member_task_id))
  );

-- ---------------------------------------------------------------------
-- Weekly links: staff read; Admin or can_edit_weekly_links write
-- ---------------------------------------------------------------------
create policy weekly_link_weeks_select on public.weekly_link_weeks
  for select to authenticated using (public.is_staff());
create policy weekly_link_weeks_write on public.weekly_link_weeks
  for insert to authenticated with check (public.can_edit_weekly_links());
create policy weekly_link_weeks_update on public.weekly_link_weeks
  for update to authenticated using (public.can_edit_weekly_links()) with check (public.can_edit_weekly_links());
create policy weekly_link_weeks_delete on public.weekly_link_weeks
  for delete to authenticated using (public.can_edit_weekly_links());

create policy weekly_links_select on public.weekly_links
  for select to authenticated using (public.is_staff());
create policy weekly_links_insert on public.weekly_links
  for insert to authenticated with check (public.can_edit_weekly_links());
create policy weekly_links_update on public.weekly_links
  for update to authenticated using (public.can_edit_weekly_links()) with check (public.can_edit_weekly_links());
create policy weekly_links_delete on public.weekly_links
  for delete to authenticated using (public.can_edit_weekly_links());

-- ---------------------------------------------------------------------
-- Client reports: staff read, Admin write, portal reads visible reports
-- ---------------------------------------------------------------------
create policy client_reports_select_staff on public.client_reports
  for select to authenticated using (public.is_staff());
create policy client_reports_select_portal on public.client_reports
  for select to authenticated
  using (client_id = public.portal_client_id() and not hidden_from_client);
create policy client_reports_insert on public.client_reports
  for insert to authenticated with check (public.is_admin());
create policy client_reports_update on public.client_reports
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy client_reports_delete on public.client_reports
  for delete to authenticated using (public.is_admin() or public.is_lead());

-- ---------------------------------------------------------------------
-- Weekly messages: staff read, Admin write
-- ---------------------------------------------------------------------
create policy weekly_messages_select on public.weekly_messages
  for select to authenticated using (public.is_staff());
create policy weekly_messages_insert on public.weekly_messages
  for insert to authenticated with check (public.is_admin());
create policy weekly_messages_update on public.weekly_messages
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy weekly_messages_delete on public.weekly_messages
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- Team chat: members of a channel only
-- ---------------------------------------------------------------------
create policy chat_channels_select on public.chat_channels
  for select to authenticated using (public.is_chat_member(id));
create policy chat_channels_insert on public.chat_channels
  for insert to authenticated
  with check (public.is_staff() and created_by = public.my_profile_id());
create policy chat_channels_update on public.chat_channels
  for update to authenticated
  using (public.is_admin() or (is_group and created_by = public.my_profile_id()))
  with check (public.is_admin() or (is_group and created_by = public.my_profile_id()));
create policy chat_channels_delete on public.chat_channels
  for delete to authenticated using (public.is_admin() or (is_group and created_by = public.my_profile_id()));

create policy chat_members_select on public.chat_members
  for select to authenticated using (public.is_chat_member(channel_id));
create policy chat_members_insert on public.chat_members
  for insert to authenticated
  with check (
    public.is_admin()
    or exists (select 1 from public.chat_channels c
               where c.id = channel_id and not c.is_dm and c.created_by = public.my_profile_id())
  );
create policy chat_members_update_self on public.chat_members
  for update to authenticated
  using (user_id = public.my_profile_id()) with check (user_id = public.my_profile_id());
create policy chat_members_delete on public.chat_members
  for delete to authenticated
  using (
    user_id = public.my_profile_id()
    or public.is_admin()
    or exists (select 1 from public.chat_channels c
               where c.id = channel_id and c.is_group and c.created_by = public.my_profile_id())
  );

create policy chat_messages_select on public.chat_messages
  for select to authenticated using (public.is_chat_member(channel_id));
create policy chat_messages_insert on public.chat_messages
  for insert to authenticated
  with check (sender_id = public.my_profile_id() and public.is_chat_member(channel_id));
create policy chat_messages_update_own on public.chat_messages
  for update to authenticated
  using (sender_id = public.my_profile_id())
  with check (sender_id = public.my_profile_id() and public.is_chat_member(channel_id));
create policy chat_messages_delete on public.chat_messages
  for delete to authenticated
  using (sender_id = public.my_profile_id() or public.is_admin());

-- ---------------------------------------------------------------------
-- Activity log: staff read; staff may add comments as themselves.
-- Everything else is written by triggers and server code.
-- ---------------------------------------------------------------------
create policy activity_log_select on public.activity_log
  for select to authenticated using (public.is_staff());
create policy activity_log_comment on public.activity_log
  for insert to authenticated
  with check (public.is_staff() and actor_id = public.my_profile_id() and action = 'comment'
              and message is not null and length(btrim(message)) > 0);

-- ---------------------------------------------------------------------
-- Blockers: staff read and add; Admin updates and deletes
-- ---------------------------------------------------------------------
create policy blockers_select on public.blockers
  for select to authenticated using (public.is_staff());
create policy blockers_insert on public.blockers
  for insert to authenticated
  with check (public.is_staff() and created_by = public.my_profile_id());
create policy blockers_update on public.blockers
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy blockers_delete on public.blockers
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- Rules and playbook: staff read, Admin write
-- ---------------------------------------------------------------------
create policy playbook_select on public.playbook_entries
  for select to authenticated using (public.is_staff());
create policy playbook_insert on public.playbook_entries
  for insert to authenticated with check (public.is_admin());
create policy playbook_update on public.playbook_entries
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy playbook_delete on public.playbook_entries
  for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------
-- Job runs: staff read (Ops page). Written by the service role only.
-- app_settings: no policies at all, so no API user can read it.
-- ---------------------------------------------------------------------
create policy job_runs_select on public.job_runs
  for select to authenticated using (public.is_staff());

-- =====================================================================
-- Storage (spec 5.4): private buckets, signed URLs from server code.
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('client-reports', 'client-reports', false, 20971520, array['application/pdf']),
  ('chat-attachments', 'chat-attachments', false, 10485760, array[
     'image/png', 'image/jpeg', 'image/gif', 'image/webp',
     'application/pdf', 'text/plain', 'text/csv',
     'application/msword',
     'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
     'application/vnd.ms-excel',
     'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
     'application/vnd.ms-powerpoint',
     'application/vnd.openxmlformats-officedocument.presentationml.presentation',
     'application/zip']),
  ('backups', 'backups', false, null, null)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- client-reports: object names are {client_code}/{yyyy-mm}/{uuid}.pdf
create policy "client-reports staff read" on storage.objects
  for select to authenticated
  using (bucket_id = 'client-reports' and public.is_staff());
create policy "client-reports admin insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'client-reports' and public.is_admin()
              and name ~ '^PXL-[0-9]{3}/[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}\.pdf$');
create policy "client-reports admin update" on storage.objects
  for update to authenticated
  using (bucket_id = 'client-reports' and public.is_admin())
  with check (bucket_id = 'client-reports' and public.is_admin());
create policy "client-reports admin delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'client-reports' and (public.is_admin() or public.is_lead()));
create policy "client-reports portal read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'client-reports' and exists (
      select 1 from public.client_reports r
      where r.storage_path = 'client-reports/' || name
        and r.client_id = public.portal_client_id()
        and not r.hidden_from_client
    )
  );

-- chat-attachments: object names are {channel_id}/{uuid}-{file name}
create policy "chat-attachments member read" on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-attachments'
         and public.is_chat_member(public.try_uuid((storage.foldername(name))[1])));
create policy "chat-attachments member insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-attachments'
              and public.is_chat_member(public.try_uuid((storage.foldername(name))[1])));
create policy "chat-attachments owner delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat-attachments' and (owner_id = auth.uid()::text or public.is_admin()));

-- backups: no API policies; only the service role (weekly_backup job) can use it.

-- =====================================================================
-- Realtime (spec 5.3): postgres_changes for these tables. Realtime applies
-- RLS and column privileges per subscriber, so the encrypted password
-- column on users_profile is never broadcast.
-- =====================================================================
do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array[
    'tracker_entries', 'evidence_links', 'client_reports', 'weekly_messages', 'chat_messages',
    'chat_members', 'client_assignments', 'clients', 'tasks_master', 'users_profile',
    'member_tasks', 'weekly_links'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- Client portal sign-in: server only
-- ---------------------------------------------------------------------
alter table public.portal_auth_attempts enable row level security;
revoke all on public.portal_auth_attempts from anon, authenticated;
revoke execute on function public.sync_portal_email() from authenticated;
revoke execute on function public.auth_user_id_by_email(text) from authenticated;
revoke execute on function public.portal_snapshot(uuid, date) from authenticated;
grant execute on function public.auth_user_id_by_email(text), public.portal_snapshot(uuid, date) to service_role;

-- Scheduled job helpers and Today
revoke execute on function public.job_due_counts(date) from authenticated;
revoke execute on function public.job_weekend_carry(date, date) from authenticated;
grant execute on function public.job_due_counts(date), public.job_weekend_carry(date, date) to service_role;

-- ---------------------------------------------------------------------
-- Function grants, applied last so every function above is covered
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

-- Round 10: the hiring sender key column stays unreadable after the blanket grants above.
revoke select on public.hiring_sender from authenticated;
grant select (id, from_email, from_name, reply_to, provider, resend_domain_id, domain_status, dns_records, verified_at, last_test_at,
              last_test_ok, pending_since, updated_by, updated_at, smtp_host, smtp_port, smtp_pass_last4) on public.hiring_sender to authenticated;
revoke execute on function public.hiring_anonymise_due(date), public.hiring_anonymise(uuid) from authenticated, anon, public;
