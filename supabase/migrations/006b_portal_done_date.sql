-- Round 9b: a Done cell with no done_at (imported or marked Done before done_at existed)
-- is dated by when its first working proof link was added, before falling back to its due date.
-- Fixes portals showing 0 for this month when links were added this month on cells due last month.
-- Idempotent. Changes no data.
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
                       then coalesce((e.done_at at time zone 'Asia/Kolkata')::date,
                                     (select (min(l0.created_at) at time zone 'Asia/Kolkata')::date
                                        from public.evidence_links l0
                                       where l0.tracker_entry_id = e.id and not public.link_is_broken(l0.http_status)),
                                     least(e.due_date, p_today)) end,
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
$$;
