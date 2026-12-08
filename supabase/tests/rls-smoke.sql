-- =====================================================================
-- LOCAL TESTING ONLY. RLS and business-rule smoke test.
-- Runs against a database prepared with local-supabase-stub.sql,
-- schema.sql, policies.sql, local-users.sql and seed.sql. Every check
-- raises an exception on failure; the transaction is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP 1
begin;

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  execute 'reset role';
  if p_user is null then
    perform set_config('request.jwt.claims', '', true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
  end if;
end
$$;

create function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAILED: %', p_msg;
  end if;
  raise notice 'ok  %', p_msg;
end
$$;

-- True when the statement raises (RLS refusal or a business rule). Runs in a subtransaction.
create function pg_temp.fails(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return true;
end
$$;

-- schema.sql revokes execute from PUBLIC by default, so the helpers are granted here.
grant execute on function pg_temp.act_as(uuid), pg_temp.expect(boolean, text), pg_temp.fails(text) to authenticated, anon;

-- Ids used below
create temp table ids as
select
  (select id from public.clients where client_code = 'PXL-024') as client_a,     -- Member 5 assigned
  (select id from public.clients where client_code = 'PXL-029') as client_b, -- Member 4 assigned, not Member 5
  (select id from public.tasks_master where task_code = 'TASK-001') as admin_task,
  (select t.id from public.tasks_master t where t.owner_label = 'Member 4 / Member 5' order by t.sort_order limit 1) as offpage_task,
  (select t.id from public.tasks_master t where t.owner_label = 'Member 1' order by t.sort_order limit 1) as member1_task,
  (select id from public.chat_channels where name = 'seo-team') as seo_team;
grant select on ids to authenticated;

-- Staff can read; anon has nothing ----------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
select pg_temp.expect((select count(*) from public.tracker_entries) = 8961, 'member reads all 8,961 tracker entries');
select pg_temp.expect((select count(*) from public.clients) = 29, 'member reads 29 clients');

-- Member cannot change Tracker status (RLS filters the update to 0 rows)
with u as (
  update public.tracker_entries set status = 'Done'
  where client_id = (select client_a from ids) and task_id = (select offpage_task from ids) returning 1
)
select pg_temp.expect((select count(*) from u) = 0, 'member cannot change a Tracker status');

do $$ begin
  perform 1 from public.app_settings;
  raise exception 'FAILED: member read app_settings';
exception when insufficient_privilege then raise notice 'ok  member cannot read app_settings';
end $$;

do $$ begin
  perform password_display_encrypted_for_admin_handoff from public.users_profile;
  raise exception 'FAILED: member read password column';
exception when insufficient_privilege then raise notice 'ok  member cannot read the encrypted password column';
end $$;

select pg_temp.expect((select count(*) from public.team_public) = 8, 'team_public lists 8 members');

-- Member may change only own chat_sound
update public.users_profile set chat_sound = false where id = '00000000-0000-0000-0000-000000000006';
select pg_temp.expect((select not chat_sound from public.users_profile where short_name = 'Member 5'), 'member turns own chat sound off');
do $$ begin
  update public.users_profile set role = 'admin' where id = '00000000-0000-0000-0000-000000000006';
  raise exception 'FAILED: member promoted self';
exception when insufficient_privilege then raise notice 'ok  member cannot promote self';
end $$;

-- Lead approval: member denied, lead on assigned client allowed
do $$ begin
  perform public.set_lead_approval(
    (select id from public.tracker_entries where client_id = (select client_a from ids) and task_id = (select offpage_task from ids)),
    'Approved');
  raise exception 'FAILED: member set lead approval';
exception when insufficient_privilege then raise notice 'ok  member cannot set lead approval';
end $$;

-- Evidence links: own task on assigned client allowed, unassigned client denied
insert into public.evidence_links (tracker_entry_id, url, added_by)
select e.id, 'https://example.com/proof', '00000000-0000-0000-0000-000000000006'
from public.tracker_entries e where e.client_id = (select client_a from ids) and e.task_id = (select offpage_task from ids);
select pg_temp.expect(true, 'member adds proof link to own task on assigned client');
do $$ begin
  insert into public.evidence_links (tracker_entry_id, url, added_by)
  select e.id, 'https://example.com/proof', '00000000-0000-0000-0000-000000000006'
  from public.tracker_entries e where e.client_id = (select client_b from ids) and e.task_id = (select offpage_task from ids);
  raise exception 'FAILED: member added link on unassigned client';
exception when insufficient_privilege then raise notice 'ok  member cannot add proof link on an unassigned client';
end $$;

-- Member weekly task: approvals stripped on insert, cannot self-approve
insert into public.member_tasks (owner_id, client_id, title, due_date, lead_approval, admin_approval)
values ('00000000-0000-0000-0000-000000000006', (select client_a from ids), 'Instagram Reel', date '2026-11-30', 'Approved', 'Approved');
select pg_temp.expect((select lead_approval is null and admin_approval is null from public.member_tasks where title = 'Instagram Reel'),
  'member cannot pre-approve own task');
do $$ begin
  update public.member_tasks set lead_approval = 'Approved' where title = 'Instagram Reel';
  raise exception 'FAILED: member self-approved';
exception when insufficient_privilege then raise notice 'ok  member cannot lead-approve own task';
end $$;

-- Chat: Member 3 is not in #seo-team -----------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000004'); -- Member 3
select pg_temp.expect((select count(*) from public.chat_channels where name = 'seo-team') = 0, 'non-member cannot see #seo-team');
do $$ begin
  insert into public.chat_messages (channel_id, sender_id, body)
  values ((select seo_team from ids), '00000000-0000-0000-0000-000000000004', 'hello');
  raise exception 'FAILED: non-member posted';
exception when insufficient_privilege then raise notice 'ok  non-member cannot post in #seo-team';
end $$;
select pg_temp.expect((select count(*) from public.chat_channels where name = 'general') = 1, 'member sees #general');

-- Lead ---------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000002'); -- Member 1
select pg_temp.expect(
  (public.set_lead_approval(
     (select id from public.tracker_entries where client_id = (select client_a from ids) and task_id = (select member1_task from ids)),
     'Approved')).lead_approval = 'Approved',
  'lead approves a task on an assigned client');
with u as (update public.tracker_entries set status = 'Done' where client_id = (select client_a from ids) returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'lead cannot change Tracker status directly');
select pg_temp.expect((public.set_member_task_lead_approval((select id from public.member_tasks where title = 'Instagram Reel'), 'Approved')).lead_approval = 'Approved',
  'lead approves a member task');

-- Admin --------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
do $$ begin
  update public.tracker_entries set admin_approval = 'Approved'
  where client_id = (select client_a from ids) and task_id = (select offpage_task from ids);
  raise exception 'FAILED: admin approved without lead approval';
exception when check_violation then raise notice 'ok  admin approval needs lead approval first';
end $$;

update public.tracker_entries set admin_approval = 'Approved'
where client_id = (select client_a from ids) and task_id = (select member1_task from ids);
select pg_temp.expect(
  (select status = 'Done' and admin_approved_by = '00000000-0000-0000-0000-000000000001'
   from public.tracker_entries where client_id = (select client_a from ids) and task_id = (select member1_task from ids)),
  'admin approval after lead approval marks the cell Done');

update public.tracker_entries set admin_approval = 'Approved'
where client_id = (select client_a from ids) and task_id = (select admin_task from ids);
select pg_temp.expect(
  (select status = 'Done' from public.tracker_entries where client_id = (select client_a from ids) and task_id = (select admin_task from ids)),
  'Admin-owned task needs no lead approval');

select pg_temp.expect(
  (select count(*) from public.activity_log where entity_type = 'tracker_entries' and action = 'admin_approval_changed'
     and actor_id = '00000000-0000-0000-0000-000000000001') = 2,
  'status changes are written to activity_log');

do $$ begin
  update public.users_profile set role = 'member' where short_name = 'Admin';
  raise exception 'FAILED: last admin removed';
exception when check_violation then raise notice 'ok  last Admin cannot be removed';
end $$;

-- Dates recompute and auto-create
update public.clients set onboarding_date = date '2026-10-22' where client_code = 'PXL-024';
select pg_temp.expect(
  (select start_date = date '2026-10-22' from public.tracker_entries where client_id = (select client_a from ids) and task_id = (select admin_task from ids)),
  'changing onboarding date recomputes windows');

insert into public.clients (client_code, name, onboarding_date, sort_order) values ('PXL-030', 'Test Client', date '2026-11-29', 0);
select pg_temp.expect(
  (select count(*) from public.tracker_entries e join public.clients c on c.id = e.client_id where c.client_code = 'PXL-030') = 309,
  'new client gets 309 tracker entries');
select pg_temp.expect(
  (select count(*) from public.activity_log where entity_type = 'clients' and action = 'created') = 1,
  'new client logged once (not 309 times)');

insert into public.tasks_master (task_code, phase_seq, phase_code, phase_name, title, owner_label, when_rule, offset_days, offset_end_days, sort_order)
values ('TASK-310', 3, 'P2', 'M2 Launch & optimization', 'Instagram Reel (new)', 'Member 4 / Member 5', 'Day 35 - 40', 34, 39, 1000);
select pg_temp.expect(
  (select count(*) from public.tracker_entries e join public.tasks_master t on t.id = e.task_id where t.task_code = 'TASK-310') = 30,
  'new task gets one entry per client');

-- Tracker grid read and evidence guard ----------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
select pg_temp.expect(
  jsonb_array_length(public.tracker_grid() -> 'tasks') = (select count(*) from public.tasks_master where archived_at is null)
  and jsonb_array_length(public.tracker_grid() -> 'clients') = (select count(*) from public.clients where archived_at is null)
  and not exists (
    select 1 from jsonb_array_elements(public.tracker_grid() -> 'clients') c
    where length(c ->> 's') <> (select count(*) from public.tasks_master where archived_at is null)
       or length(c ->> 'p') <> length(c ->> 's') or length(c ->> 'v') <> length(c ->> 's')),
  'tracker_grid returns one status, proof and visibility character per task for every client');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.tracker_grid() -> 'clients') c, regexp_matches(c ->> 'p', '1', 'g')) >= 1,
  'tracker_grid flags cells with proof links');
insert into public.evidence_links (tracker_entry_id, url, http_status, added_by)
select e.id, 'https://example.com/faked', 200, public.my_profile_id()
  from public.tracker_entries e
 where e.client_id = (select client_a from ids) and e.task_id = (select offpage_task from ids);
select pg_temp.expect(
  (select http_status from public.evidence_links where url = 'https://example.com/faked') is null,
  'member cannot fake an HTTP 200 on a proof link');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
do $$ begin
  perform public.tracker_grid();
  raise exception 'FAILED: portal user opened the Tracker grid';
exception when insufficient_privilege then raise notice 'ok  portal user cannot open the Tracker grid';
end $$;

-- Shared weekly tab and per-client Client-visible ----------------------
select pg_temp.act_as(null);
select pg_temp.expect(
  (select count(*) from public.users_profile where weekly_tab = 'Member 2 / Member 3') = 2
  and (select count(*) from public.users_profile where weekly_tab is null) = 6,
  'Member 2 and Member 3 share one weekly tab, the rest have their own');
select pg_temp.expect(
  not exists (
    select 1 from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
    where e.client_visible is distinct from t.client_visible and t.task_code <> 'TASK-310'
  ),
  'client_visible on each cell starts from tasks_master.client_visible');
select pg_temp.expect(
  (select count(*) from public.tasks_master where when_rule like '%' || chr(8211) || '%') = 0,
  'no en dash in When labels');

-- Admin hides one cell for one client only; the other 28 clients keep it.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
update public.tracker_entries set client_visible = false
 where client_id = (select client_a from ids) and task_id = (select offpage_task from ids);
select pg_temp.expect(
  (select count(*) from public.tracker_entries
    where task_id = (select offpage_task from ids) and client_visible) =
  (select count(*) from public.tracker_entries where task_id = (select offpage_task from ids)) - 1,
  'Client-visible toggle changes one client only');
select pg_temp.expect(
  exists (select 1 from public.activity_log where action = 'client_visible_changed'),
  'Client-visible change is in the activity log');
-- Mark it Done in the past so the portal would otherwise see it.
update public.tracker_entries set status = 'Done', due_date = public.today_ist() - 1
 where client_id = (select client_a from ids) and task_id = (select offpage_task from ids);
update public.tracker_entries set status = 'Done', due_date = public.today_ist() - 1, client_visible = true
 where client_id = (select client_a from ids) and task_id = (select admin_task from ids);

-- Member cannot flip Client-visible
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
with u as (
  update public.tracker_entries set client_visible = true
  where client_id = (select client_a from ids) and task_id = (select offpage_task from ids) returning 1
)
select pg_temp.expect((select count(*) from u) = 0, 'member cannot change Client-visible');

-- Weekly tables and Weekly links (phase 3) -------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
select pg_temp.expect(
  jsonb_array_length(public.weekly_table(array['00000000-0000-0000-0000-000000000006'::uuid], date_trunc('month', public.today_ist())::date) -> 'entries') >= 0,
  'member can load own weekly table');
select pg_temp.expect(
  not exists (
    select 1 from jsonb_array_elements(public.weekly_table(array['00000000-0000-0000-0000-000000000006'::uuid], date_trunc('month', public.today_ist())::date) -> 'entries') e
    where (e ->> 'status') = 'NA'),
  'weekly table leaves out NA cells');
select pg_temp.expect(
  not exists (
    select 1 from jsonb_array_elements(public.weekly_table(array['00000000-0000-0000-0000-000000000006'::uuid], date_trunc('month', public.today_ist())::date) -> 'entries') e
    where not exists (select 1 from public.client_assignments a
                       where a.user_id = '00000000-0000-0000-0000-000000000006' and a.client_id = (e ->> 'clientId')::uuid)),
  'weekly table rows are only on assigned clients');
insert into public.member_tasks (owner_id, title, due_date)
values ('00000000-0000-0000-0000-000000000006', 'Member 5 own task', public.today_ist());
select pg_temp.expect((select count(*) from public.member_tasks where title = 'Member 5 own task') = 1, 'member adds an own task');
select pg_temp.expect(
  pg_temp.fails($$insert into public.member_tasks (owner_id, title, due_date)
                  values ('00000000-0000-0000-0000-000000000005', 'for Member 4', public.today_ist())$$),
  'member cannot add a task to another table');
select pg_temp.fails($$update public.member_tasks set admin_approval = 'Approved' where title = 'Member 5 own task'$$);
select pg_temp.expect(
  (select admin_approval from public.member_tasks where title = 'Member 5 own task') is null,
  'member cannot approve own task');
select pg_temp.expect(
  pg_temp.fails($$insert into public.weekly_links (week_id, week_label, client_type, task_name)
                  select id, week_label, 'Restaurant', 'Forum' from public.weekly_link_weeks limit 1$$),
  'member cannot edit Weekly links');
select pg_temp.expect(
  pg_temp.fails($$insert into public.client_assignments (client_id, user_id)
                  select id, '00000000-0000-0000-0000-000000000006' from public.clients
                   where id not in (select client_id from public.client_assignments where user_id = '00000000-0000-0000-0000-000000000006') limit 1$$),
  'member cannot assign clients');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002'); -- Member 1
insert into public.weekly_links (week_id, week_label, client_type, task_name)
select id, week_label, 'Restaurant', 'Forum' from public.weekly_link_weeks limit 1;
select pg_temp.expect((select count(*) from public.weekly_links where task_name = 'Forum') >= 1, 'Member 1 edits Weekly links');
select pg_temp.expect((select count(*) from public.member_tasks where title = 'Member 5 own task') = 1, 'lead reads member tasks');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect(
  pg_temp.fails($$select public.weekly_table(array['00000000-0000-0000-0000-000000000006'::uuid], public.today_ist())$$)
  and jsonb_array_length(public.assigned_projects('00000000-0000-0000-0000-000000000006')) = 0,
  'portal user gets nothing from weekly functions');

-- Manage (phase 4) ---------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
select pg_temp.expect(
  pg_temp.fails($$select public.reorder_rows('clients', array(select id from public.clients order by sort_order desc))$$),
  'member cannot reorder clients');
select pg_temp.expect(
  pg_temp.fails($$select public.set_task_owners((select member1_task from ids), 'Member 5')$$),
  'member cannot change task owners');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
create temp table last_member as select id from public.users_profile order by sort_order desc, id limit 1;
grant select on last_member to authenticated;
select pg_temp.expect(
  public.reorder_rows('team', array(select id from public.users_profile order by sort_order desc, id)) > 0,
  'Admin reorders the team in one call');
select pg_temp.expect(
  (select id from public.users_profile order by sort_order limit 1) = (select id from last_member),
  'the new team order is saved');
select public.set_task_owners((select member1_task from ids), 'Member 1 / Member 5');
select pg_temp.expect(
  (select count(*) from public.task_owners where task_id = (select member1_task from ids)) = 2
  and (select owner_label from public.tasks_master where id = (select member1_task from ids)) = 'Member 1 / Member 5',
  'Admin sets task owners from a label');
select pg_temp.expect(
  pg_temp.fails($$select public.set_task_owners((select member1_task from ids), 'Nobody')$$),
  'unknown owner names are refused');
select pg_temp.expect(
  pg_temp.fails($$update public.users_profile set role = 'member' where short_name = 'Admin'$$),
  'the last Admin cannot be removed');

-- Client 360, reports and weekly messages (phase 5) -------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
update public.tracker_entries set status = 'Done'
 where client_id = (select client_a from ids) and task_id = (select offpage_task from ids);
select pg_temp.expect(
  (select done_at from public.tracker_entries where client_id = (select client_a from ids) and task_id = (select offpage_task from ids)) is not null,
  'marking Done stamps done_at');
select pg_temp.expect(
  jsonb_array_length(public.client_360((select client_a from ids)) -> 'doneThisWeek') >= 1,
  'Client 360 lists tasks done this week');
select pg_temp.expect(
  jsonb_array_length(public.weekly_message_facts((select client_a from ids), public.week_start_ist()) -> 'done') >= 1,
  'weekly message facts include this week''s Done task');
insert into public.client_reports (client_id, month_label, month_date, report_type, file_url, hidden_from_client)
values ((select client_a from ids), 'November 2026', '2026-11-01', 'Monthly SEO report', 'https://drive.google.com/file/d/x', true);
select pg_temp.expect(
  public.weekly_message_facts((select client_a from ids), public.week_start_ist()) -> 'report' = 'null'::jsonb,
  'a hidden report is not mentioned to the client');
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
select pg_temp.expect((public.client_360((select client_a from ids)) -> 'client' ->> 'code') = 'PXL-024', 'member can open Client 360');
select pg_temp.expect(
  pg_temp.fails($$select public.weekly_message_facts((select client_a from ids), public.week_start_ist())$$),
  'member cannot generate a weekly message');
select pg_temp.expect(
  pg_temp.fails($$insert into public.client_reports (client_id, month_label, month_date, report_type, file_url)
                  values ((select client_a from ids), 'November 2026', '2026-11-01', 'GBP insights', 'https://drive.google.com/x')$$),
  'member cannot upload a report');
with u as (update public.client_reports set hidden_from_client = false returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'member cannot unhide a report');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
update public.tracker_entries set status = null
 where client_id = (select client_a from ids) and task_id = (select offpage_task from ids);
delete from public.client_reports where report_type = 'Monthly SEO report' and file_url = 'https://drive.google.com/file/d/x';

-- Portal user --------------------------------------------------------
select pg_temp.act_as(null);
insert into public.client_portal_users (client_id, email, auth_user_id)
values ((select client_a from ids), 'owner@client.example.test', '00000000-0000-0000-0000-0000000000c1');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect(public.portal_client_id() = (select client_a from ids), 'portal_client_id resolves the client');
select pg_temp.expect((select count(*) from public.clients) = 1, 'portal user sees only own client');
select pg_temp.expect((select count(*) from public.users_profile) = 0, 'portal user sees no team members');
select pg_temp.expect((select count(*) from public.chat_messages) = 0, 'portal user sees no chat');
select pg_temp.expect(
  (select count(*) from public.tracker_entries where status = 'NA') = 0
  and (select count(*) from public.tracker_entries where client_id <> (select client_a from ids)) = 0,
  'portal user sees only own visible entries');
select pg_temp.expect((select count(*) from public.member_tasks) = 0, 'portal user sees no weekly tasks');
select pg_temp.expect(
  not exists (select 1 from public.tracker_entries where task_id = (select offpage_task from ids)),
  'portal user does not see a cell hidden for their client');
select pg_temp.expect(
  exists (select 1 from public.tracker_entries where task_id = (select admin_task from ids))
  and exists (select 1 from public.tasks_master where id = (select admin_task from ids)),
  'portal user sees a Done cell made client-visible for their client, with its task title');
select pg_temp.expect(
  not exists (select 1 from public.tasks_master where id = (select offpage_task from ids)),
  'portal user does not see the task title of a hidden cell');

select pg_temp.expect(pg_temp.fails('select count(*) from public.portal_auth_attempts'), 'portal user cannot read sign-in attempts');
select pg_temp.expect(pg_temp.fails($q$select public.portal_snapshot(public.portal_client_id(), current_date)$q$), 'portal user cannot call the service-only portal snapshot');
select pg_temp.expect(pg_temp.fails($q$select public.auth_user_id_by_email('owner@client.example.test')$q$), 'portal user cannot look up auth users by email');

-- Portal email sync (Manage edits clients.portal_email) --------------
select pg_temp.act_as(null);
update public.clients set portal_email = 'New.Owner@Client.example.test' where id = (select client_a from ids);
select pg_temp.expect(
  exists (select 1 from public.client_portal_users where client_id = (select client_a from ids) and email = 'new.owner@client.example.test')
  and not exists (select 1 from public.client_portal_users where client_id = (select client_a from ids) and email = 'owner@client.example.test'),
  'changing the portal email replaces who can sign in');
update public.clients set portal_email = null where id = (select client_a from ids);
select pg_temp.expect(not exists (select 1 from public.client_portal_users where client_id = (select client_a from ids)), 'clearing the portal email removes portal access');
select pg_temp.expect(
  (public.portal_snapshot((select client_a from ids), public.today_ist()) -> 'entries') @? '$[*] ? (@.status == "NA")' = false,
  'portal snapshot never includes NA cells');

-- Today, Rules & blockers, Ops (spec 3.1, 3.8, 8) --------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
select pg_temp.expect(pg_temp.fails('select public.today_overview()'), 'member cannot open Today');
select pg_temp.expect(pg_temp.fails('select public.job_due_counts(current_date)'), 'member cannot call a job helper');
select pg_temp.expect(pg_temp.fails('select public.job_weekend_carry(current_date - 7, current_date)'), 'member cannot run the week-end carry');
insert into public.blockers (blocked_by, owner_id, created_by) values ('Login for Search Console missing', public.my_profile_id(), public.my_profile_id());
select pg_temp.expect((select count(*) from public.blockers where blocked_by = 'Login for Search Console missing') = 1, 'member can add a blocker');
select pg_temp.expect(
  pg_temp.fails($q$insert into public.blockers (blocked_by, created_by) values ('x as someone else', '00000000-0000-0000-0000-000000000001')$q$),
  'member cannot add a blocker in someone else''s name');
with u as (update public.blockers set status = 'Handover' returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'member cannot change a blocker');
with d as (delete from public.blockers returning 1)
select pg_temp.expect((select count(*) from d) = 0, 'member cannot delete a blocker');
select pg_temp.expect(
  pg_temp.fails($q$insert into public.playbook_entries (kind, title, body) values ('rule', 'x', 'y')$q$),
  'member cannot add a rule');
with u as (update public.playbook_entries set body = 'changed' returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'member cannot edit rules or the playbook');
select pg_temp.expect((select count(*) from public.playbook_entries where kind = 'rule') = 6, 'member reads the 6 rules');
select pg_temp.expect(pg_temp.fails($q$insert into public.job_runs (job_key) values ('nightly_sync')$q$), 'member cannot write job runs');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
select pg_temp.expect(jsonb_typeof(public.today_overview() -> 'approvals') = 'array', 'Admin opens Today');
with u as (update public.blockers set status = 'Handover' where blocked_by = 'Login for Search Console missing' returning 1)
select pg_temp.expect((select count(*) from u) = 1, 'Admin can change a blocker');
select pg_temp.expect(pg_temp.fails('select public.job_due_counts(current_date)'), 'Admin cannot call a job helper from the browser either');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect(
  (select count(*) from public.blockers) = 0 and (select count(*) from public.playbook_entries) = 0 and (select count(*) from public.job_runs) = 0,
  'portal user sees no blockers, rules or job runs');

-- QA round 1 -----------------------------------------------------------
select pg_temp.act_as(null);
reset role;
insert into public.client_reports (client_id, month_label, month_date, report_type, file_url, status, uploaded_by)
values ((select client_a from ids), 'QA Month', date '2026-10-01', 'Website audit', 'https://example.com/r1', 'Ready', '00000000-0000-0000-0000-000000000001'),
       ((select client_a from ids), 'QA Month', date '2026-10-01', 'GBP insights', 'https://example.com/r2', 'Ready', '00000000-0000-0000-0000-000000000001');
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5, not a Lead
with d as (delete from public.client_reports where month_label = 'QA Month' returning 1)
select pg_temp.expect((select count(*) from d) = 0, 'item 33: a member who is not a Lead cannot delete a report');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002'); -- Member 1, a Lead
with d as (delete from public.client_reports where month_label = 'QA Month' and report_type = 'Website audit' returning 1)
select pg_temp.expect((select count(*) from d) = 1, 'item 33: a Lead can delete a report');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
with d as (delete from public.client_reports where month_label = 'QA Month' returning 1)
select pg_temp.expect((select count(*) from d) = 1, 'item 33: an Admin can delete a report');

select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
insert into public.chat_messages (channel_id, sender_id, body)
values ((select seo_team from ids), '00000000-0000-0000-0000-000000000001', 'QA original');
update public.chat_messages set body = 'QA edited', created_at = now() - interval '9 days', attachments = '[{"x":1}]'::jsonb
 where body = 'QA original';
select pg_temp.expect(
  (select edited_at is not null and created_at > now() - interval '1 day' and attachments = '[]'::jsonb from public.chat_messages where body = 'QA edited'),
  'item 32: an edit changes only the text and stamps edited_at');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
with u as (update public.chat_messages set body = 'hijack' where body = 'QA edited' returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'item 32: nobody can edit someone else''s message');
with d as (delete from public.chat_messages where body = 'QA edited' returning 1)
select pg_temp.expect((select count(*) from d) = 0, 'item 32: a member cannot delete someone else''s message');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
with d as (delete from public.chat_messages where body = 'QA edited' returning 1)
select pg_temp.expect((select count(*) from d) = 1, 'item 32: the sender can delete their own message');

select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
select pg_temp.expect(
  pg_temp.fails($q$select public.admin_reveal_password('00000000-0000-0000-0000-000000000002', 'k')$q$),
  'item 34: a member cannot reveal a password');
select pg_temp.expect(
  pg_temp.fails($q$select public.admin_set_password_display('00000000-0000-0000-0000-000000000002', 'Secret-123', 'k')$q$),
  'item 1: a member cannot set a display password');
select pg_temp.act_as(null);
reset role;
select pg_temp.expect(
  not has_function_privilege('anon', 'public.admin_set_password_display(uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.admin_reveal_password(uuid, text, text)', 'execute'),
  'items 1 and 34: anon cannot run the password functions');
select pg_temp.expect(
  has_function_privilege('authenticated', 'public.admin_set_password_display(uuid, text, text)', 'execute'),
  'item 1: signed-in users may call the password function (it checks for Admin itself)');

-- QA round 2 -----------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
create temp table e7 as select id, coalesce(client_visible, false) as v0 from public.tracker_entries order by id limit 1;
grant select on e7 to authenticated;
update public.tracker_entries set client_visible = not (select v0 from e7) where id = (select id from e7);
update public.tracker_entries set client_visible = (select v0 from e7) where id = (select id from e7);
update public.tracker_entries set client_visible = not (select v0 from e7) where id = (select id from e7);
select pg_temp.expect(
  (select count(*) from public.activity_log where entity_id = (select id::text from e7) and action = 'client_visible_changed') = 1,
  'item 7: three quick client-visible toggles leave one activity entry');
select pg_temp.expect(
  (select (after ->> 'client_visible')::boolean from public.activity_log where entity_id = (select id::text from e7) and action = 'client_visible_changed')
    is distinct from (select v0 from e7),
  'item 7: the entry shows the final value');
update public.tracker_entries set client_visible = (select v0 from e7) where id = (select id from e7);
select pg_temp.expect(
  (select count(*) from public.activity_log where entity_id = (select id::text from e7) and action = 'client_visible_changed') = 0,
  'item 7: toggling back to where it began leaves no entry');

-- Item 2: Weekly lists every entry Today counts for the current week, even across a month edge.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
create temp table w2 as select public.week_start_ist(public.today_ist()) as ws;
grant select on w2 to authenticated;
select pg_temp.act_as(null);
reset role;
update public.tracker_entries set due_date = (select ws from w2), carried_over_count = 0, status = null, admin_approval = null
 where id = (select id from e7);
update public.tracker_entries set due_date = (select ws from w2) + 6, carried_over_count = 0, status = null, admin_approval = null
 where id = (select id from public.tracker_entries where id <> (select id from e7) order by id limit 1);
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.weekly_table(array(select id from public.users_profile where role = 'admin'), (select ws from w2))->'entries') x
    where (x->>'due')::date between (select ws from w2) and (select ws from w2) + 6)
  >= (select (o->>'open')::int from jsonb_array_elements(public.today_overview()->'workload') o
       where o->>'id' = '00000000-0000-0000-0000-000000000001') - (select count(*) from public.member_tasks),
  'item 2: Weekly lists at least the entries Today counts for the week, in the week''s first month');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.weekly_table(array(select id from public.users_profile where role = 'admin'), ((select ws from w2) + 6))->'entries') x
    where (x->>'due')::date = (select ws from w2))
  = (select count(*) from jsonb_array_elements(public.weekly_table(array(select id from public.users_profile where role = 'admin'), (select ws from w2))->'entries') x
    where (x->>'due')::date = (select ws from w2)),
  'item 2: the week''s first day shows in the Weekly table of both months the week touches');

-- Round 6 item 4: a staff session is never a portal user, even if a portal row holds its id.
select pg_temp.act_as(null);
insert into public.client_portal_users (client_id, email, auth_user_id)
values ((select client_a from ids), 'staff-polluted@client.example.test', '00000000-0000-0000-0000-000000000001');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect(public.portal_client_id() is null, 'round 6: staff session is not a portal user');

-- Round 8: a newly added active member is in #general at once, and reactivating re-joins it.
select pg_temp.act_as(null);
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'new-member@agency.example.test');
insert into public.users_profile (id, name, short_name, role, function, work_email, sort_order)
values ('00000000-0000-0000-0000-0000000000d1', 'New Member', 'NewM', 'member', 'Test', 'new-member@agency.example.test', 99);
select pg_temp.expect(
  exists (select 1 from public.chat_members m join public.chat_channels c on c.id = m.channel_id
           where c.name = 'general' and not c.is_dm and m.user_id = '00000000-0000-0000-0000-0000000000d1'),
  'round 8: a new active member is in #general');
update public.users_profile set is_active = false where id = '00000000-0000-0000-0000-0000000000d1';
delete from public.chat_members where user_id = '00000000-0000-0000-0000-0000000000d1';
update public.users_profile set is_active = true where id = '00000000-0000-0000-0000-0000000000d1';
select pg_temp.expect(
  exists (select 1 from public.chat_members m join public.chat_channels c on c.id = m.channel_id
           where c.name = 'general' and not c.is_dm and m.user_id = '00000000-0000-0000-0000-0000000000d1'),
  'round 8: reactivating a member re-joins #general');

-- Round 8b: services must come from the allowed list; a member cannot write them at all.
select pg_temp.act_as(null);
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
with u as (update public.clients set services = array['Meta Ads'] where id = (select client_a from ids) returning 1)
select pg_temp.expect((select count(*) from u) = 0, 'round 8b: a member cannot write services');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
do $$
declare bad boolean := false;
begin
  begin
    update public.clients set services = array['Billboards'] where client_code = 'PXL-024';
  exception when check_violation then bad := true;
  end;
  perform pg_temp.expect(bad, 'round 8b: a value outside the list is rejected');
end $$;
update public.clients set services = array['Meta Ads','Website'] where client_code = 'PXL-024';
select pg_temp.expect((select services from public.clients where client_code = 'PXL-024') = array['Meta Ads','Website'], 'round 8b: an allowed list is saved');

-- Round 9: link state, task visibility, reassigning a client, today's tasks, portal snapshot.
select pg_temp.act_as(null);
select pg_temp.expect(
  public.link_is_broken(404) and public.link_is_broken(410) and not public.link_is_broken(403)
  and not public.link_is_broken(0) and not public.link_is_broken(null) and not public.link_is_broken(200),
  'round 9: only 404 and 410 are broken links');

select pg_temp.act_as('00000000-0000-0000-0000-000000000001'); -- Admin
select public.set_task_client_visible((select offpage_task from ids), false);
select pg_temp.expect(
  (select count(*) from public.tracker_entries where task_id = (select offpage_task from ids) and client_visible) = 0
  and not (select client_visible from public.tasks_master where id = (select offpage_task from ids)),
  'round 9: hiding a task hides every existing cell');
select public.set_task_client_visible((select offpage_task from ids), true);
select pg_temp.expect(
  (select count(*) from public.tracker_entries where task_id = (select offpage_task from ids) and not client_visible) = 0,
  'round 9: showing a task shows every existing cell');
select pg_temp.act_as('00000000-0000-0000-0000-000000000006'); -- Member 5
do $$ begin
  perform public.set_task_client_visible((select offpage_task from ids), false);
  raise exception 'FAILED: member changed task visibility';
exception when insufficient_privilege then raise notice 'ok  round 9: member cannot change task visibility';
end $$;

-- reassign: Member 5 -> Member 1 for client A
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select public.reassign_client((select client_a from ids), '00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000002');
select pg_temp.expect(
  not exists (select 1 from public.client_assignments where client_id = (select client_a from ids) and user_id = '00000000-0000-0000-0000-000000000006')
  and exists (select 1 from public.client_assignments where client_id = (select client_a from ids) and user_id = '00000000-0000-0000-0000-000000000002'),
  'round 9: reassign moves the assignment');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.weekly_table(array['00000000-0000-0000-0000-000000000006']::uuid[], public.today_ist())->'entries') x where x->>'clientCode' = 'PXL-024') = 0,
  'round 9: the client leaves the first member weekly table');
do $$ begin
  perform public.reassign_client((select client_a from ids), '00000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: second reassign did not fail';
exception when invalid_parameter_value then raise notice 'ok  round 9: moving twice fails cleanly';
end $$;
do $$ begin
  perform public.reassign_client((select client_a from ids), '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: same member accepted';
exception when invalid_parameter_value then raise notice 'ok  round 9: moving to the same member fails';
end $$;
select pg_temp.act_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.reassign_client((select client_a from ids), '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000006');
  raise exception 'FAILED: member reassigned a client';
exception when insufficient_privilege or invalid_parameter_value then raise notice 'ok  round 9: a member cannot reassign';
end $$;

-- Today's tasks: numbers come from the function, and a non-staff caller is refused.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect(
  (public.tasks_on_day('00000000-0000-0000-0000-000000000002', public.today_ist())) ?& array['dueToday','inProgress','overdueCount','own','inProgressCount','dueTodayCount'],
  'round 9: tasks_on_day returns the agreed shape');
select pg_temp.act_as(null);
do $$ begin
  perform public.tasks_on_day('00000000-0000-0000-0000-000000000002', current_date);
  raise exception 'FAILED: anon read tasks';
exception when insufficient_privilege then raise notice 'ok  round 9: anon cannot read tasks_on_day';
end $$;

-- Portal snapshot: Done is shown even when due in the future; only 404 and 410 links are hidden.
select pg_temp.act_as(null);
update public.tracker_entries set status = 'Done', client_visible = true, due_date = public.today_ist() + 3, start_date = public.today_ist() - 5
 where client_id = (select client_a from ids) and task_id = (select offpage_task from ids);
insert into public.evidence_links (tracker_entry_id, url, http_status, added_by)
select e.id, u.url, u.code, '00000000-0000-0000-0000-000000000001'
  from public.tracker_entries e, (values ('https://example.com/r9-403', 403), ('https://example.com/r9-404', 404), ('https://example.com/r9-ok', 200)) u(url, code)
 where e.client_id = (select client_a from ids) and e.task_id = (select offpage_task from ids);
select pg_temp.expect(
  exists (select 1 from jsonb_array_elements(public.portal_snapshot((select client_a from ids), public.today_ist())->'entries') x
           where x->>'status' = 'Done' and (x->>'due')::date > public.today_ist() and x->>'doneOn' is not null),
  'round 9: a Done cell due in the future is in the portal snapshot with a doneOn date');
select pg_temp.expect(
  (select count(*) from jsonb_array_elements(public.portal_snapshot((select client_a from ids), public.today_ist())->'entries') x,
          jsonb_array_elements(x->'links') l where l->>'url' = 'https://example.com/r9-403') = 1
  and (select count(*) from jsonb_array_elements(public.portal_snapshot((select client_a from ids), public.today_ist())->'entries') x,
          jsonb_array_elements(x->'links') l where l->>'url' = 'https://example.com/r9-404') = 0,
  'round 9: the 403 link is kept and the 404 link is hidden in the portal snapshot');


-- =====================================================================
-- Round 10: Hiring (internal ATS)
-- =====================================================================
select pg_temp.act_as(null);
create temp table hids as select gen_random_uuid() as opening, gen_random_uuid() as stage, gen_random_uuid() as c1, gen_random_uuid() as c2,
  gen_random_uuid() as app1, gen_random_uuid() as app2, gen_random_uuid() as iv1;
grant all on hids to authenticated;
insert into public.job_openings (id, title, hiring_manager_id) select opening, 'Opening A', '00000000-0000-0000-0000-000000000004' from hids;
insert into public.opening_stages (id, opening_id, name, kind, sort_order) select stage, opening, 'Applied', 'applied', 1 from hids;
insert into public.opening_comp (opening_id, salary_min, salary_max) select opening, 500000, 900000 from hids;
insert into public.candidates (id, full_name, email) select c1, 'Candidate A', 'candidate-a@example.test' from hids;
insert into public.candidates (id, full_name, email) select c2, 'Candidate B', 'candidate-b@example.test' from hids;
insert into public.candidate_comp (candidate_id, expected_ctc, current_ctc) select c1, 900000, 700000 from hids;
insert into public.applications (id, candidate_id, opening_id, stage_id) select app1, c1, opening, stage from hids;
insert into public.applications (id, candidate_id, opening_id, stage_id) select app2, c2, opening, stage from hids;
insert into public.interviews (id, application_id, stage_id, starts_at, ics_uid) select iv1, app1, stage, now() - interval '1 hour', 'uid-r10@test' from hids;
insert into public.interview_panel (interview_id, user_id) select iv1, u from hids, unnest(array['00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003']::uuid[]) u;

-- Interviewer: only the assigned candidate, and no salary.
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect((select count(*) from public.candidates where id in (select c1 from hids)) = 1, 'round 10: an interviewer sees the candidate they are assigned to');
select pg_temp.expect((select count(*) from public.candidates where id in (select c2 from hids)) = 0, 'round 10: an interviewer does not see an unassigned candidate');
select pg_temp.expect((select count(*) from public.candidate_comp) = 0, 'round 10: an interviewer cannot read salary rows');
select pg_temp.expect((select expected_ctc from public.candidates_safe where id = (select c1 from hids)) is null, 'round 10: candidates_safe hides salary from an interviewer');
select pg_temp.expect(public.has_hiring_access(), 'round 10: an interviewer has hiring access');
select pg_temp.expect((select count(*) from public.job_openings where id = (select opening from hids)) = 1 and (select count(*) from public.opening_stages where opening_id = (select opening from hids)) = 1, 'round 10: an interviewer sees the title and stages of the opening they interview for');
select pg_temp.expect((select count(*) from public.opening_comp) = 0, 'round 10: an interviewer cannot see the opening salary band');

-- A member with no hiring role sees nothing.
select pg_temp.act_as('00000000-0000-0000-0000-000000000005');
select pg_temp.expect(not public.has_hiring_access(), 'round 10: a member with no hiring role has no Hiring access');
select pg_temp.expect((select count(*) from public.candidates) = 0 and (select count(*) from public.job_openings) = 0 and (select count(*) from public.applications) = 0, 'round 10: a member with no role sees no hiring data');
select pg_temp.expect(pg_temp.fails($q$insert into public.candidates (full_name, email) values ('X', 'x@example.test')$q$), 'round 10: a member with no role cannot add a candidate');

-- Hiring manager of the opening sees salary.
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect((select expected_ctc from public.candidates_safe where id = (select c1 from hids)) = 900000, 'round 10: the opening hiring manager sees salary');
select pg_temp.expect((select count(*) from public.opening_comp) = 1, 'round 10: the opening hiring manager sees the opening salary band');
select pg_temp.expect((select count(*) from public.candidates where id in (select c1 from hids union select c2 from hids)) = 2, 'round 10: the hiring manager sees every candidate on the opening');

-- Scorecards are blind until the viewer submits their own.
select pg_temp.act_as('00000000-0000-0000-0000-000000000003');
insert into public.scorecards (interview_id, interviewer_id, ratings, recommendation, submitted_at)
select iv1, '00000000-0000-0000-0000-000000000003', '{"role_skills":3}', 'Yes', now() from hids;
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect((select count(*) from public.scorecards where interviewer_id = '00000000-0000-0000-0000-000000000003') = 0, 'round 10: another interviewer scorecard is hidden before I submit mine');
insert into public.scorecards (interview_id, interviewer_id, ratings, recommendation, submitted_at)
select iv1, '00000000-0000-0000-0000-000000000002', '{"role_skills":2}', 'No', now() from hids;
select pg_temp.expect((select count(*) from public.scorecards where interviewer_id = '00000000-0000-0000-0000-000000000003') = 1, 'round 10: other scorecards show after I submit mine');
select pg_temp.fails($q$update public.scorecards set recommendation = 'Strong yes' where interviewer_id = '00000000-0000-0000-0000-000000000002'$q$);
select pg_temp.expect((select recommendation from public.scorecards where interviewer_id = '00000000-0000-0000-0000-000000000002') = 'No', 'round 10: a submitted scorecard is locked');

-- Offers: only an Admin approves.
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
insert into public.offer_letters (application_id, fields, status) select app1, '{"ctc":"x"}', 'Pending approval' from hids;
select pg_temp.expect(pg_temp.fails($q$update public.offer_letters set status = 'Approved'$q$), 'round 10: a hiring manager cannot approve an offer');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
update public.offer_letters set status = 'Approved', approved_by = '00000000-0000-0000-0000-000000000001';
select pg_temp.expect((select status from public.offer_letters limit 1) = 'Approved', 'round 10: an Admin approves an offer');
select pg_temp.act_as('00000000-0000-0000-0000-000000000002');
select pg_temp.expect((select count(*) from public.offer_letters) = 0, 'round 10: an interviewer cannot see offers');

-- The hiring sender row and its key.
select pg_temp.act_as(null);
insert into public.hiring_sender (id, from_email, domain_status, api_key_enc) values (1, 'hiring@example.test', 'verified', '\x0102')
  on conflict (id) do update set from_email = excluded.from_email, domain_status = excluded.domain_status, api_key_enc = excluded.api_key_enc;
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect((select count(*) from public.hiring_sender) = 0, 'round 10: a hiring manager cannot read the hiring sender');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from public.hiring_sender) = 1, 'round 10: an Admin reads the hiring sender');
select pg_temp.expect(pg_temp.fails($q$select api_key_enc from public.hiring_sender$q$), 'round 10: the sender key is not readable even by an Admin session');

-- Retention: anonymise is service-side only.
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect(pg_temp.fails($q$select public.hiring_anonymise((select c2 from hids))$q$), 'round 10: a signed-in Admin cannot call the anonymiser');
select pg_temp.act_as(null);
select public.hiring_anonymise((select c2 from hids));
select pg_temp.expect((select full_name = 'Anonymised' and email is null and anonymised_at is not null from public.candidates where id = (select c2 from hids)), 'round 10: anonymising erases personal data and keeps the row');
select pg_temp.expect(exists (select 1 from public.applications where id = (select app2 from hids)), 'round 10: the application row stays for counts');

-- =====================================================================
-- Round 11: Google SMTP sender, offer letter settings, interview rounds, template keys
-- =====================================================================
select pg_temp.act_as(null);
update public.hiring_sender set provider = 'smtp', smtp_pass_enc = '\x0a0b0c', smtp_pass_last4 = '0000' where id = 1;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect(pg_temp.fails($q$select smtp_pass_enc from public.hiring_sender$q$), 'round 11: the SMTP password is not readable even by an Admin session');
select pg_temp.expect(pg_temp.fails($q$select * from public.hiring_sender$q$), 'round 11: select * on the sender fails for browser roles (secret columns)');
select pg_temp.expect((select provider = 'smtp' and smtp_pass_last4 = '0000' and smtp_host = 'smtp.gmail.com' and smtp_port = 465 from public.hiring_sender), 'round 11: an Admin reads provider, host, port and the last four');
select pg_temp.act_as(null);
select pg_temp.expect(
  exists (select 1 from public.activity_log where entity_type = 'hiring.hiring_sender' and after->>'smtp_pass_enc' = '***')
  and not exists (select 1 from public.activity_log where entity_type = 'hiring.hiring_sender' and (after::text like '%0a0b0c%' or before::text like '%0a0b0c%')),
  'round 11: the audit trail masks the SMTP password');
select pg_temp.expect((select column_default from information_schema.columns where table_name = 'hiring_sender' and column_name = 'provider') like '%smtp%', 'round 11: new senders default to SMTP');
select pg_temp.expect(pg_temp.fails($q$insert into public.hiring_sender (id, provider) values (2, 'other')$q$), 'round 11: only resend and smtp are valid providers');

-- Offer letter settings are Admin only.
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect((select count(*) from public.offer_letter_settings) = 0, 'round 11: a hiring manager cannot read the offer letter settings');
select pg_temp.expect(pg_temp.fails($q$update public.offer_letter_settings set company_email = 'x@example.test'$q$) or (select count(*) from public.offer_letter_settings where company_email = 'x@example.test') = 0, 'round 11: a hiring manager cannot change the offer letter settings');
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
update public.offer_letter_settings set company_email = 'sender@example.test', logo_path = 'branding/logo.png' where id = 1;
select pg_temp.expect((select company_email = 'sender@example.test' and default_probation_months = 2 and default_notice_days = 15 and default_acceptance_days = 2 and default_comp_label = 'Stipend' from public.offer_letter_settings), 'round 11: an Admin reads and writes the offer letter settings, with the numeric defaults');
select pg_temp.expect(exists (select 1 from public.activity_log where entity_type = 'hiring.offer_letter_settings'), 'round 11: offer letter settings changes are audited');

-- Logo and signature files: no browser session can read the branding folder.
select pg_temp.act_as(null);
insert into storage.objects (bucket_id, name) values ('hiring-offers', 'branding/logo.png') on conflict do nothing;
select pg_temp.act_as('00000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from storage.objects where bucket_id = 'hiring-offers' and name like 'branding/%') = 0, 'round 11: branding files are unreadable from a browser session, Admin included');
select pg_temp.act_as('00000000-0000-0000-0000-000000000004');
select pg_temp.expect((select count(*) from storage.objects where bucket_id = 'hiring-offers' and name like 'branding/%') = 0, 'round 11: branding files are unreadable for a hiring manager');
select pg_temp.act_as(null);
select pg_temp.expect('image/png' = any ((select allowed_mime_types from storage.buckets where id = 'hiring-offers')::text[]) and 'image/jpeg' = any ((select allowed_mime_types from storage.buckets where id = 'hiring-offers')::text[]) and 'application/pdf' = any ((select allowed_mime_types from storage.buckets where id = 'hiring-offers')::text[]), 'round 11: the offers bucket takes PNG, JPEG and PDF');

-- Template keys and the built-ins.
select pg_temp.expect((select count(*) from public.email_templates where system_key in ('interview_invite','reschedule','rejection','offer','offer_reminder')) = 5, 'round 11: the five built-in templates carry system keys');
select pg_temp.expect(not exists (select 1 from public.email_templates where kind not in ('interview_invite','reschedule','rejection','offer','custom')) and pg_temp.fails($q$insert into public.email_templates (kind, name, subject, body) values ('assignment', 'x', 'x', 'x')$q$), 'round 11: the assignment template kind is gone');
select pg_temp.expect(pg_temp.fails($q$update public.email_templates set button_label = 'Go' where system_key = 'reschedule'$q$), 'round 11: a button needs both a label and a link');
select pg_temp.expect((select button_label = 'View and accept offer' and button_link = 'offer_link' from public.email_templates where system_key = 'offer_reminder'), 'round 11: the offer reminder carries its button');

-- The Assignment migration: a fixture with an assignment stage that holds a candidate survives as an interview round, and running 008 twice is safe.
alter table public.opening_stages drop constraint opening_stages_kind_check;
alter table public.email_templates drop constraint email_templates_kind_check;
alter table public.interviews alter column stage_id drop not null;
insert into public.opening_stages (id, opening_id, name, kind, sort_order) select gen_random_uuid(), opening, 'Assignment', 'assignment', 2 from hids;
insert into public.opening_stages (id, opening_id, name, kind, sort_order) select gen_random_uuid(), opening, 'Take-home', 'assignment', 3 from hids;
update public.applications set stage_id = (select s.id from public.opening_stages s where s.name = 'Assignment' and s.opening_id = (select opening from hids)) where id = (select app1 from hids);
insert into public.interviews (id, application_id, stage_id, starts_at, ics_uid) select gen_random_uuid(), app1, null, now(), 'uid-r11@test' from hids;
insert into public.email_templates (kind, name, subject, body) values ('assignment', 'Assignment', 'Next step for {{opening_title}}', 'Edited body');
insert into public.email_templates (kind, name, subject, body) values ('custom', 'Test email', 'Hiring email test', E'This is a test of the hiring sender for {{company_name}}.\n\nRegards,\n{{sender_name}}');
update public.hiring_settings set stage_template = '[{"name":"Applied","kind":"applied"},{"name":"Assignment","kind":"assignment"},{"name":"Hired","kind":"hired"},{"name":"Rejected","kind":"rejected"}]'::jsonb where id = 1;
\i supabase/migrations/008_hiring_round11.sql
\i supabase/migrations/008_hiring_round11.sql
select pg_temp.expect(not exists (select 1 from public.opening_stages where kind = 'assignment'), 'round 11: no assignment stage remains after the migration');
select pg_temp.expect((select s.kind = 'interview' and s.name = 'Interview round 1' from public.applications a join public.opening_stages s on s.id = a.stage_id where a.id = (select app1 from hids)), 'round 11: a stage named Assignment that holds a candidate becomes the next free Interview round');
select pg_temp.expect((select kind = 'interview' from public.opening_stages where name = 'Take-home' and opening_id = (select opening from hids)), 'round 11: a renamed assignment stage keeps its name and becomes an interview round');
select pg_temp.expect((select count(*) from public.interviews where application_id = (select app1 from hids) and stage_id is null) = 0, 'round 11: interviews without a round take the application stage');
select pg_temp.expect((select kind = 'custom' and body = 'Edited body' from public.email_templates where name = 'Assignment'), 'round 11: an edited Assignment template is kept as a custom template');
select pg_temp.expect(not exists (select 1 from public.email_templates where name = 'Test email'), 'round 11: the unmodified seeded Test email is removed');
select pg_temp.expect((select stage_template->1->>'kind' = 'interview' and stage_template->1->>'name' = 'Interview round 2' from public.hiring_settings where id = 1), 'round 11: the stage template converts assignment entries');
select pg_temp.expect((select column_default like '%Interview round 2%' from information_schema.columns where table_name = 'hiring_settings' and column_name = 'stage_template'), 'round 11: the stage template default lists two interview rounds');
select pg_temp.expect(pg_temp.fails($q$insert into public.opening_stages (opening_id, name, kind, sort_order) select opening, 'Nope', 'assignment', 9 from hids$q$), 'round 11: the assignment stage kind is no longer allowed');
select pg_temp.expect((select count(*) from public.email_templates where system_key is not null) = 5, 'round 11: running the migration twice leaves one row per built-in template');

rollback;
