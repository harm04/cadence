-- QA round 9 fixes. Idempotent: safe to run twice.

-- ---------------------------------------------------------------------
-- QA round 9
-- ---------------------------------------------------------------------
-- Link state: only 404 and 410 mean a proof link is really gone. Every other
-- non-2xx code (403, 429, 5xx, 0 no reply) means the site refused our server.
create or replace function public.link_is_broken(p_code int)
returns boolean language sql immutable as $$
  select coalesce(p_code in (404, 410), false)
$$;

-- Admin changes a task's Client-visible flag: every existing cell follows.
create or replace function public.set_task_client_visible(p_task_id uuid, p_value boolean)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.tasks_master set client_visible = p_value where id = p_task_id;
  if not found then
    raise exception 'That task was not found or you may not change it.' using errcode = 'insufficient_privilege';
  end if;
  update public.tracker_entries set client_visible = p_value where task_id = p_task_id and client_visible is distinct from p_value;
end
$$;

-- Move a client from one team member's weekly table to another's, in one step.
create or replace function public.reassign_client(p_client_id uuid, p_from uuid, p_to uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_from = p_to then
    raise exception 'Pick a different member to move the client to.' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.client_assignments where client_id = p_client_id and user_id = p_from) then
    raise exception 'That client is not assigned to the first member.' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.client_assignments (client_id, user_id) values (p_client_id, p_to) on conflict do nothing;
  delete from public.client_assignments where client_id = p_client_id and user_id = p_from;
  if not exists (select 1 from public.client_assignments where client_id = p_client_id and user_id = p_to) then
    raise exception 'You may not move this client.' using errcode = 'insufficient_privilege';
  end if;
end
$$;

-- What one member has on a day: due that day, in progress, overdue count, own tasks.
create or replace function public.tasks_on_day(p_user_id uuid, p_day date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_out jsonb;
begin
  if not public.is_staff() then
    raise exception 'Only Pixelizt team members can see this.' using errcode = 'insufficient_privilege';
  end if;
  with cells as (
    select distinct on (e.id) c.client_code, c.name as client_name, t.task_code, t.title, e.status::text as status,
           (e.due_date + 7 * e.carried_over_count) as due, e.start_date as start, c.sort_order as sc, t.sort_order as st
      from public.tracker_entries e
      join public.task_owners o on o.task_id = e.task_id and o.user_id = p_user_id
      join public.client_assignments a on a.client_id = e.client_id and a.user_id = o.user_id
      join public.clients c on c.id = e.client_id and c.archived_at is null
      join public.tasks_master t on t.id = e.task_id and t.archived_at is null
     where e.status is distinct from 'NA'
  ),
  due_today as (select * from cells where due = p_day and status is distinct from 'Done' order by sc, st limit 50),
  prog as (select * from cells where start <= p_day and p_day < due and status is distinct from 'Done' order by due, sc, st limit 50),
  own as (
    select c.client_code, c.name as client_name, m.title, m.due_date
      from public.member_tasks m left join public.clients c on c.id = m.client_id
     where m.owner_id = p_user_id and m.due_date = p_day
     order by m.created_at limit 50
  )
  select jsonb_build_object(
    'dueToday', coalesce((select jsonb_agg(jsonb_build_object('clientCode', d.client_code, 'clientName', d.client_name, 'taskCode', d.task_code,
                 'title', d.title, 'status', d.status, 'due', d.due, 'start', d.start) order by d.sc, d.st) from due_today d), '[]'::jsonb),
    'inProgress', coalesce((select jsonb_agg(jsonb_build_object('clientCode', d.client_code, 'clientName', d.client_name, 'taskCode', d.task_code,
                 'title', d.title, 'status', d.status, 'due', d.due, 'start', d.start) order by d.due, d.sc, d.st) from prog d), '[]'::jsonb),
    'dueTodayCount', (select count(*) from cells where due = p_day and status is distinct from 'Done'),
    'inProgressCount', (select count(*) from cells where start <= p_day and p_day < due and status is distinct from 'Done'),
    'overdueCount', (select count(*) from cells where due < p_day and status = 'Due'),
    'own', coalesce((select jsonb_agg(jsonb_build_object('clientCode', o.client_code, 'clientName', o.client_name, 'taskCode', null,
                 'title', o.title, 'status', null, 'due', o.due_date, 'start', null)) from own o), '[]'::jsonb)
  ) into v_out;
  return v_out;
end
$$;

grant execute on function public.link_is_broken(int) to authenticated, service_role;
grant execute on function public.set_task_client_visible(uuid, boolean) to authenticated, service_role;
grant execute on function public.reassign_client(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.tasks_on_day(uuid, date) to authenticated, service_role;

create or replace function public.portal_snapshot(p_client_id uuid, p_today date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'client', (
      select jsonb_build_object('id', c.id, 'code', c.client_code, 'name', c.name, 'type', c.client_type,
        'onboarding', c.onboarding_date, 'portalEmail', c.portal_email)
      from public.clients c where c.id = p_client_id
    ),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'status', e.status, 'start', e.start_date, 'due', e.due_date,
        'task', t.title, 'phase', t.phase_name, 'updated', e.updated_at,
        'doneOn', case when e.status = 'Done'
                       then coalesce((e.done_at at time zone 'Asia/Kolkata')::date, least(e.due_date, p_today)) end,
        'links', coalesce((
          select jsonb_agg(jsonb_build_object('url', l.url, 'code', l.http_status, 'added', l.created_at) order by l.created_at)
          from public.evidence_links l
          where l.tracker_entry_id = e.id and not public.link_is_broken(l.http_status)
        ), '[]'::jsonb)
      ) order by e.due_date desc, t.sort_order)
      from public.tracker_entries e
      join public.tasks_master t on t.id = e.task_id and t.archived_at is null
      where e.client_id = p_client_id
        and e.client_visible
        and (
          e.status = 'Done'
          or (e.status = 'Due' and e.start_date <= p_today)
          or (e.status is distinct from 'NA' and e.status is distinct from 'Done'
              and e.start_date > p_today and e.start_date <= p_today + 14)
        )
    ), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'type', r.report_type, 'month', r.month_label, 'monthDate', r.month_date,
        'status', r.status, 'fileName', r.file_name, 'uploaded', r.uploaded_at,
        'hasFile', r.storage_path is not null, 'hasLink', r.file_url is not null
      ) order by r.uploaded_at desc)
      from public.client_reports r
      where r.client_id = p_client_id and not r.hidden_from_client and r.status in ('Ready', 'Sent')
    ), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'weekStart', m.week_start, 'body', m.body, 'sent', m.sent_at)
        order by m.week_start desc)
      from public.weekly_messages m
      where m.client_id = p_client_id and m.status = 'Sent'
    ), '[]'::jsonb)
  )
$$;;

create or replace function public.client_360(p_client_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_today date := public.today_ist();
  v_week date := public.week_start_ist();
  v_result jsonb;
begin
  if not public.is_staff() then
    raise exception 'Only Pixelizt team members can open Client 360.' using errcode = 'insufficient_privilege';
  end if;
  select jsonb_build_object(
    'client', jsonb_build_object(
      'id', c.id, 'code', c.client_code, 'name', c.name, 'type', c.client_type, 'newOld', c.status_new_old,
      'onboarding', c.onboarding_date, 'portalEmail', c.portal_email, 'sheetUrl', c.sheet_url, 'driveUrl', c.drive_url),
    'today', v_today,
    'weekStart', v_week,
    'done', (select count(*) from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
              where e.client_id = c.id and t.archived_at is null and e.status = 'Done'),
    'due', (select count(*) from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
             where e.client_id = c.id and t.archived_at is null and e.status = 'Due'),
    'links', (select count(*) from public.evidence_links l join public.tracker_entries e on e.id = l.tracker_entry_id
               where e.client_id = c.id),
    'badLinks', (select count(*) from public.evidence_links l join public.tracker_entries e on e.id = l.tracker_entry_id
                  where e.client_id = c.id and public.link_is_broken(l.http_status)),
    'phases', coalesce((
      select jsonb_agg(jsonb_build_object('seq', x.phase_seq, 'label', x.label, 'done', x.done, 'total', x.total) order by x.phase_seq)
        from (select t.phase_seq, min(t.phase_code || ' · ' || t.phase_name) as label,
                     count(*) filter (where e.status = 'Done') as done, count(*) as total
                from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
               where e.client_id = c.id and t.archived_at is null and e.start_date <= v_today
                 and e.status is distinct from 'NA'
               group by t.phase_seq) x), '[]'::jsonb),
    'overdue', coalesce((
      select jsonb_agg(jsonb_build_object('taskId', t.id, 'taskCode', t.task_code, 'title', t.title, 'owner', t.owner_label,
                                          'late', v_today - e.due_date) order by e.due_date)
        from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
       where e.client_id = c.id and t.archived_at is null and e.status = 'Due' and e.due_date < v_today - 7), '[]'::jsonb),
    'doneThisWeek', coalesce((
      select jsonb_agg(jsonb_build_object('taskId', t.id, 'taskCode', t.task_code, 'title', t.title, 'owner', t.owner_label,
                                          'links', (select count(*) from public.evidence_links l where l.tracker_entry_id = e.id))
                       order by e.done_at desc)
        from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
       where e.client_id = c.id and e.status = 'Done' and e.done_at >= (v_week::timestamp at time zone 'Asia/Kolkata')), '[]'::jsonb),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'short', p.short_name, 'isAdmin', p.role = 'admin') order by p.sort_order)
        from public.client_assignments a join public.users_profile p on p.id = a.user_id
       where a.client_id = c.id and p.is_active), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.report_type, 'month', r.month_label, 'status', r.status,
                                          'fileName', r.file_name, 'url', r.file_url, 'hidden', r.hidden_from_client)
                       order by r.month_date desc, r.uploaded_at desc)
        from public.client_reports r where r.client_id = c.id), '[]'::jsonb)
  ) into v_result
  from public.clients c
  where c.id = p_client_id;
  return v_result;
end
$$;;

create or replace function public.today_overview()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_today date := public.today_ist();
  v_ws date := public.week_start_ist(public.today_ist());
  v_we date := public.week_start_ist(public.today_ist()) + 6;
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can open Today.' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'today', v_today, 'weekStart', v_ws, 'weekEnd', v_we,
    'approvals', coalesce((
      select jsonb_agg(a order by a ->> 'due', a ->> 'clientName')
      from (
        select jsonb_build_object(
          'kind', 'entry', 'id', e.id, 'clientCode', c.client_code, 'clientName', c.name,
          'taskCode', t.task_code, 'title', t.title, 'owner', t.owner_label,
          'due', e.due_date + 7 * e.carried_over_count, 'status', e.status, 'lead', e.lead_approval,
          'skipsLead', public.task_skips_lead_approval(t.id),
          'links', (select count(*) from public.evidence_links l where l.tracker_entry_id = e.id)) as a
        from public.tracker_entries e
        join public.clients c on c.id = e.client_id and c.archived_at is null
        join public.tasks_master t on t.id = e.task_id and t.archived_at is null
        where e.admin_approval is null
          and e.status is distinct from 'NA'
          and (e.lead_approval = 'Approved' or public.task_skips_lead_approval(t.id))
          and exists (select 1 from public.evidence_links l where l.tracker_entry_id = e.id)
        union all
        select jsonb_build_object(
          'kind', 'own', 'id', m.id, 'clientCode', c.client_code, 'clientName', coalesce(c.name, 'No client'),
          'taskCode', null, 'title', m.title, 'owner', p.short_name,
          'due', m.due_date, 'status', null, 'lead', m.lead_approval,
          'skipsLead', p.role = 'admin',
          'links', (select count(*) from public.evidence_links l where l.member_task_id = m.id))
        from public.member_tasks m
        join public.team_public p on p.id = m.owner_id
        left join public.clients c on c.id = m.client_id
        where m.admin_approval is null
          and (m.lead_approval = 'Approved' or p.role = 'admin')
          and exists (select 1 from public.evidence_links l where l.member_task_id = m.id)
      ) s
    ), '[]'::jsonb),
    'overdueCount', (
      select count(*) from public.tracker_entries e
      join public.clients c on c.id = e.client_id and c.archived_at is null
      join public.tasks_master t on t.id = e.task_id and t.archived_at is null
      where e.status = 'Due' and e.due_date < v_today - 7),
    'overdue', coalesce((
      select jsonb_agg(o order by o ->> 'due')
      from (
        select jsonb_build_object('id', e.id, 'clientCode', c.client_code, 'clientName', c.name, 'taskCode', t.task_code,
          'title', t.title, 'owner', t.owner_label, 'due', e.due_date, 'days', v_today - e.due_date) as o
        from public.tracker_entries e
        join public.clients c on c.id = e.client_id and c.archived_at is null
        join public.tasks_master t on t.id = e.task_id and t.archived_at is null
        where e.status = 'Due' and e.due_date < v_today - 7
        order by e.due_date
        limit 50
      ) s
    ), '[]'::jsonb),
    'workload', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.short_name, 'color', p.avatar_color,
        'open',
          (select count(*) from public.tracker_entries e
             join public.task_owners o on o.task_id = e.task_id and o.user_id = p.id
             join public.client_assignments a on a.client_id = e.client_id and a.user_id = p.id
             join public.clients c on c.id = e.client_id and c.archived_at is null
             join public.tasks_master t on t.id = e.task_id and t.archived_at is null
            where (e.status is null or e.status = 'Due') and e.admin_approval is distinct from 'Approved'
              and (e.due_date + 7 * e.carried_over_count) between v_ws and v_we)
          + (select count(*) from public.member_tasks m
              where m.owner_id = p.id and m.admin_approval is distinct from 'Approved' and m.due_date between v_ws and v_we)
        ) order by p.sort_order)
      from public.team_public p where p.is_active
    ), '[]'::jsonb),
    'broken', coalesce((
      select jsonb_agg(b order by b ->> 'checked' desc)
      from (
        select jsonb_build_object('id', l.id, 'url', l.url, 'code', l.http_status, 'checked', l.last_checked_at,
          'clientCode', coalesce(c.client_code, c2.client_code), 'clientName', coalesce(c.name, c2.name),
          'taskCode', t.task_code, 'title', coalesce(t.title, m.title)) as b
        from public.evidence_links l
        left join public.tracker_entries e on e.id = l.tracker_entry_id
        left join public.clients c on c.id = e.client_id
        left join public.tasks_master t on t.id = e.task_id
        left join public.member_tasks m on m.id = l.member_task_id
        left join public.clients c2 on c2.id = m.client_id
        where public.link_is_broken(l.http_status)
        limit 50
      ) s
    ), '[]'::jsonb),
    'blockers', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'clientName', c.name, 'clientCode', c.client_code, 'blockedBy', b.blocked_by,
        'owner', p.short_name, 'ownerId', b.owner_id, 'status', b.status, 'days', v_today - b.since) order by b.since)
      from public.blockers b
      left join public.clients c on c.id = b.client_id
      left join public.team_public p on p.id = b.owner_id
      where b.resolved_at is null
    ), '[]'::jsonb)
  );
end
$$;;
