-- =====================================================================
-- Cadence QA round 2. Run once in the Supabase SQL editor after 001.
-- Safe to run again.
-- =====================================================================

-- Item 2: Weekly lists every task Today counts for the current week, even
-- when that week crosses a month boundary.
create or replace function public.weekly_table(p_member_ids uuid[], p_month date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_entries jsonb;
  v_own jsonb;
  -- The range actually read. QA round 2 (item 2): when the current Monday to
  -- Sunday week crosses into this month from the next or previous one, its
  -- rows are included too, so Weekly lists every task Today counts for the week.
  v_rf date := date_trunc('month', p_month)::date;
  v_rt date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_ws date := public.week_start_ist(public.today_ist());
  v_we date := public.week_start_ist(public.today_ist()) + 6;
begin
  -- Staff, or the service role (monthly_archive job).
  if not public.is_staff() and current_user <> 'service_role' then
    raise exception 'Only Pixelizt team members can open weekly tables.' using errcode = 'insufficient_privilege';
  end if;
  if current_user <> 'service_role' and v_ws <= v_rt and v_we >= v_rf then
    v_rf := least(v_rf, v_ws);
    v_rt := greatest(v_rt, v_we);
  end if;

  with cells as (
    select distinct on (e.id) e.*, (e.due_date + 7 * e.carried_over_count) as eff
      from public.tracker_entries e
      join public.task_owners o on o.task_id = e.task_id and o.user_id = any (p_member_ids)
      join public.client_assignments a on a.client_id = e.client_id and a.user_id = o.user_id
      join public.clients c on c.id = e.client_id and c.archived_at is null
      join public.tasks_master t on t.id = e.task_id and t.archived_at is null
     where e.status is distinct from 'NA'
       and (e.due_date + 7 * e.carried_over_count) between v_rf and v_rt
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'entry', 'id', x.id, 'clientId', c.id, 'clientCode', c.client_code, 'clientName', c.name,
           'taskId', t.id, 'taskCode', t.task_code, 'title', t.title, 'owner', t.owner_label,
           'ownerIds', coalesce((select jsonb_agg(o.user_id) from public.task_owners o where o.task_id = t.id), '[]'::jsonb),
           'due', x.eff, 'originalDue', x.due_date, 'carried', x.carried_over_count,
           'status', x.status, 'lead', x.lead_approval, 'admin', x.admin_approval,
           'skipsLead', public.task_skips_lead_approval(t.id),
           'links', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'url', l.url, 'http', l.http_status, 'addedBy', l.added_by) order by l.created_at)
                                from public.evidence_links l where l.tracker_entry_id = x.id), '[]'::jsonb))
         order by x.eff, c.sort_order, t.phase_seq, t.sort_order), '[]'::jsonb)
    into v_entries
    from cells x
    join public.clients c on c.id = x.client_id
    join public.tasks_master t on t.id = x.task_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'own', 'id', m.id, 'ownerId', m.owner_id, 'ownerShort', p.short_name,
           'clientId', c.id, 'clientCode', c.client_code, 'clientName', c.name,
           'title', m.title, 'due', m.due_date, 'lead', m.lead_approval, 'admin', m.admin_approval,
           'ownerIsAdmin', p.role = 'admin',
           'links', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'url', l.url, 'http', l.http_status, 'addedBy', l.added_by) order by l.created_at)
                                from public.evidence_links l where l.member_task_id = m.id), '[]'::jsonb))
         order by m.due_date, m.created_at), '[]'::jsonb)
    into v_own
    from public.member_tasks m
    join public.users_profile p on p.id = m.owner_id
    left join public.clients c on c.id = m.client_id
   where m.owner_id = any (p_member_ids)
     and m.due_date between v_rf and v_rt;

  return jsonb_build_object('entries', v_entries, 'own', v_own, 'from', v_from, 'to', v_to, 'today', public.today_ist());
end
$$;

grant execute on function public.weekly_table(uuid[], date) to authenticated, service_role;

-- Item 7: quick repeat changes of one field fold into a single activity entry.
create or replace function public.log_mutation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end;
  v_before jsonb;
  v_after jsonb;
  v_key text;
  v_entity_id text;
  v_action text;
  v_prev record;
  v_secret text[] := array['password_display_encrypted_for_admin_handoff', 'groq_api_key_enc',
                           'gemini_api_key_enc', 'slack_webhook_url_enc', 'resend_api_key_enc'];
begin
  if coalesce(current_setting('cadence.skip_activity_log', true), '') = 'on' or pg_trigger_depth() > 1 then
    return coalesce(new, old);
  end if;

  v_old := v_old - v_secret;
  v_new := v_new - v_secret;

  if tg_op = 'UPDATE' then
    v_before := '{}'::jsonb;
    v_after := '{}'::jsonb;
    for v_key in select jsonb_object_keys(v_new) loop
      if v_key not in ('updated_at', 'updated_by') and (v_new -> v_key) is distinct from (v_old -> v_key) then
        v_before := v_before || jsonb_build_object(v_key, v_old -> v_key);
        v_after := v_after || jsonb_build_object(v_key, v_new -> v_key);
      end if;
    end loop;
    if v_after = '{}'::jsonb then
      if exists (select 1 from unnest(v_secret) s where (to_jsonb(new) -> s) is distinct from (to_jsonb(old) -> s)) then
        v_action := case when tg_table_name = 'users_profile' then 'password_changed' else 'settings_secret_changed' end;
      else
        return new;
      end if;
    end if;
  else
    v_before := v_old;
    v_after := v_new;
  end if;

  v_entity_id := coalesce(
    coalesce(v_new, v_old) ->> 'id',
    concat_ws(':',
      coalesce(v_new, v_old) ->> 'client_id',
      coalesce(v_new, v_old) ->> 'task_id',
      coalesce(v_new, v_old) ->> 'channel_id',
      coalesce(v_new, v_old) ->> 'user_id'));

  if v_action is null then
    v_action := case
      when tg_op = 'INSERT' then 'created'
      when tg_op = 'DELETE' then 'deleted'
      when tg_table_name = 'tracker_entries' and v_after ? 'admin_approval' then 'admin_approval_changed'
      when tg_table_name = 'tracker_entries' and v_after ? 'lead_approval' then 'lead_approval_changed'
      when tg_table_name = 'tracker_entries' and v_after ? 'status' then 'status_changed'
      when tg_table_name = 'tracker_entries' and v_after ? 'notes' then 'notes_changed'
      when tg_table_name = 'tracker_entries' and v_after ? 'client_visible' then 'client_visible_changed'
      when (select array_agg(k) from jsonb_object_keys(v_after) k) = array['sort_order'] then 'reordered'
      else 'updated'
    end;
  end if;

  -- QA round 2 (item 7): quick repeat changes of the same field by the same
  -- person fold into one entry that runs from the first value to the last, and
  -- disappears when the value ends where it began.
  if tg_op = 'UPDATE' and v_action in ('client_visible_changed', 'status_changed') then
    select l.id, l.before into v_prev
      from public.activity_log l
     where l.entity_type = tg_table_name and l.entity_id = v_entity_id
     order by l.id desc
     limit 1;
    if v_prev.id is not null
       and exists (select 1 from public.activity_log l
                    where l.id = v_prev.id and l.action = v_action
                      and l.actor_id is not distinct from public.my_profile_id()
                      and l.created_at > now() - interval '60 seconds') then
      -- A single field that is back where the entry began: drop the entry.
      if (select count(*) from jsonb_object_keys(v_after)) = 1
         and (v_prev.before -> (select k from jsonb_object_keys(v_after) k)) is not distinct from
             (v_after -> (select k from jsonb_object_keys(v_after) k)) then
        delete from public.activity_log where id = v_prev.id;
      else
        update public.activity_log set after = v_after, created_at = now() where id = v_prev.id;
      end if;
      return new;
    end if;
  end if;

  insert into public.activity_log (actor_id, entity_type, entity_id, action, before, after)
  values (public.my_profile_id(), tg_table_name, v_entity_id, v_action, v_before, v_after);

  return coalesce(new, old);
end
$$;
