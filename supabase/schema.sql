-- =====================================================================
-- Cadence by Pixelizt: database schema (spec section 5)
-- Run order: schema.sql, policies.sql, (npm run db:users), seed.sql, cron.sql
-- Safe to run once on a fresh Supabase project. Times are stored in UTC,
-- business dates are Asia/Kolkata (IST).
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
create type public.user_role as enum ('admin', 'member');
create type public.tracker_status as enum ('Due', 'Done', 'NA'); -- null = not marked
create type public.lead_approval as enum ('Pending', 'Approved', 'Redo');
create type public.admin_approval as enum ('Approved', 'Redo');
create type public.report_status as enum ('Preparing', 'Ready', 'Sent');
create type public.client_type as enum ('Restaurant', 'Clinics', 'E-commerce', 'Salon / Spa', 'Real Estate', 'Other');
create type public.new_old as enum ('New', 'Old');

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.users_profile (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  short_name text not null unique,
  role public.user_role not null default 'member',
  function text,
  work_email text unique,
  is_lead boolean not null default false,
  can_edit_weekly_links boolean not null default false,
  -- Weekly table tab this member appears under. Null means a tab of their own
  -- (named after short_name). Members with the same label share one tab,
  -- e.g. 'Member 2 / Member 3' as in the seed weekly tabs.
  weekly_tab text check (weekly_tab is null or length(btrim(weekly_tab)) > 0),
  password_display_encrypted_for_admin_handoff bytea,
  chat_sound boolean not null default true,
  avatar_color text check (avatar_color is null or avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
  sort_order numeric not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  client_code text not null unique check (client_code ~ '^PXL-[0-9]{3}$'),
  name text not null,
  client_type public.client_type not null default 'Restaurant',
  status_new_old public.new_old not null default 'New',
  onboarding_date date not null,
  portal_email text,
  sheet_url text check (sheet_url is null or sheet_url ~* '^https?://'),
  drive_url text check (drive_url is null or drive_url ~* '^https?://'),
  sort_order numeric not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.client_portal_users (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  email text not null check (email = lower(email) and position('@' in email) > 1),
  auth_user_id uuid references auth.users (id) on delete set null,
  unique (client_id, email)
);

create table public.client_assignments (
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid not null references public.users_profile (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (client_id, user_id)
);

create table public.tasks_master (
  id uuid primary key default gen_random_uuid(),
  task_code text not null unique check (task_code ~ '^TASK-[0-9]{3,}$'),
  phase_seq int not null check (phase_seq > 0),
  phase_code text not null,
  phase_name text not null,
  title text not null,
  owner_label text not null,
  owner_function text,
  when_rule text not null,
  offset_days int not null check (offset_days >= 0),
  offset_end_days int not null,
  client_visible boolean not null default true,
  sort_order numeric not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (offset_end_days >= offset_days)
);

create table public.task_owners (
  task_id uuid not null references public.tasks_master (id) on delete cascade,
  user_id uuid not null references public.users_profile (id) on delete cascade,
  primary key (task_id, user_id)
);

create table public.tracker_entries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  task_id uuid not null references public.tasks_master (id) on delete cascade,
  status public.tracker_status,
  start_date date not null,
  due_date date not null,
  lead_approval public.lead_approval,
  lead_approved_by uuid references public.users_profile (id),
  admin_approval public.admin_approval,
  admin_approved_by uuid references public.users_profile (id),
  notes text,
  -- Per client: whether this cell shows in that client's portal. Starts from
  -- tasks_master.client_visible when the cell is created.
  client_visible boolean not null default false,
  carried_over_count int not null default 0,
  -- When the cell last became Done (set by trigger). Drives "Done this week"
  -- in Client 360 and the weekly message.
  done_at timestamptz,
  updated_by uuid references public.users_profile (id),
  updated_at timestamptz not null default now(),
  unique (client_id, task_id)
);

create table public.member_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users_profile (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  title text not null check (length(btrim(title)) > 0),
  due_date date not null,
  lead_approval public.lead_approval,
  admin_approval public.admin_approval,
  created_at timestamptz not null default now()
);

create table public.evidence_links (
  id uuid primary key default gen_random_uuid(),
  tracker_entry_id uuid references public.tracker_entries (id) on delete cascade,
  member_task_id uuid references public.member_tasks (id) on delete cascade,
  url text not null check (url ~* '^https?://'),
  http_status int,
  last_checked_at timestamptz,
  added_by uuid not null references public.users_profile (id),
  created_at timestamptz not null default now(),
  check (num_nonnulls(tracker_entry_id, member_task_id) = 1)
);

create table public.weekly_link_weeks (
  id uuid primary key default gen_random_uuid(),
  week_label text not null unique,
  week_start date not null,
  week_end date not null,
  created_by uuid references public.users_profile (id),
  created_at timestamptz not null default now(),
  check (week_end >= week_start)
);

create table public.weekly_links (
  id uuid primary key default gen_random_uuid(),
  week_id uuid not null references public.weekly_link_weeks (id) on delete cascade,
  week_label text not null,
  client_type public.client_type not null,
  task_name text not null,
  platforms text,
  keywords text,
  topics text,
  sort_order numeric not null default 0,
  updated_by uuid references public.users_profile (id),
  updated_at timestamptz not null default now()
);

create table public.client_reports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  month_label text not null,
  month_date date not null check (extract(day from month_date) = 1),
  report_type text not null check (report_type in ('Monthly SEO report', 'Monthly SEO + GBP', 'GBP insights', 'Website audit')),
  file_url text check (file_url is null or file_url ~* '^https?://'),
  storage_path text,
  file_name text,
  status public.report_status not null default 'Ready',
  hidden_from_client boolean not null default false,
  uploaded_by uuid references public.users_profile (id),
  uploaded_at timestamptz not null default now(),
  check (file_url is not null or storage_path is not null)
);

create table public.weekly_messages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  week_start date not null,
  checks jsonb not null,
  body text not null,
  status text not null default 'Draft ready' check (status in ('Draft ready', 'Sent')),
  generated_by uuid references public.users_profile (id),
  model text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (client_id, week_start)
);

create table public.chat_channels (
  id uuid primary key default gen_random_uuid(),
  name text check (name is null or name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  is_dm boolean not null default false,
  is_group boolean not null default false,
  created_by uuid references public.users_profile (id),
  created_at timestamptz not null default now(),
  check ((is_dm and name is null) or (not is_dm and name is not null))
);
create unique index chat_channels_name_key on public.chat_channels (name) where name is not null;

create table public.chat_members (
  channel_id uuid not null references public.chat_channels (id) on delete cascade,
  user_id uuid not null references public.users_profile (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (channel_id, user_id)
);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.chat_channels (id) on delete cascade,
  sender_id uuid not null references public.users_profile (id),
  body text,
  shared_entity_type text check (shared_entity_type in ('task', 'client', 'report', 'screen')),
  shared_entity_id text,
  shared_entities jsonb not null default '[]'::jsonb,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  check (jsonb_typeof(attachments) = 'array' and jsonb_typeof(shared_entities) = 'array')
);

create table public.activity_log (
  id bigserial primary key,
  actor_id uuid references public.users_profile (id) on delete set null,
  entity_type text not null,
  entity_id text not null,
  action text not null,
  before jsonb,
  after jsonb,
  message text,
  created_at timestamptz not null default now()
);

create table public.blockers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients (id) on delete cascade,
  blocked_by text not null,
  owner_id uuid references public.users_profile (id),
  status text not null default 'Blocked',
  since date not null default ((now() at time zone 'Asia/Kolkata')::date),
  resolved_at timestamptz,
  created_by uuid references public.users_profile (id)
);

create table public.playbook_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'playbook' check (kind in ('playbook', 'rule', 'checklist')),
  title text not null,
  body text not null,
  sort_order numeric not null default 0
);

create table public.app_settings (
  id int primary key default 1 check (id = 1),
  groq_api_key_enc bytea,
  gemini_api_key_enc bytea,
  slack_webhook_url_enc bytea,
  resend_api_key_enc bytea,
  resend_from_email text,
  pilot_model_primary text default 'llama-3.3-70b-versatile',
  pilot_model_fallback text default 'gemini-2.0-flash',
  updated_by uuid references public.users_profile (id),
  updated_at timestamptz not null default now()
);

create table public.job_runs (
  id bigserial primary key,
  job_key text not null check (job_key in ('nightly_sync', 'weekend_carry', 'health_daily', 'weekly_backup', 'monthly_archive', 'portal_refresh', 'hiring_sender_check')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  summary jsonb
);

-- ---------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------
create index tracker_entries_due_date_idx on public.tracker_entries (due_date);
create index tracker_entries_status_idx on public.tracker_entries (status);
create index tracker_entries_task_idx on public.tracker_entries (task_id);
create index tracker_entries_done_at_idx on public.tracker_entries (done_at) where done_at is not null;
create index clients_sort_idx on public.clients (sort_order);
create index tasks_master_order_idx on public.tasks_master (phase_seq, sort_order);
create index users_profile_sort_idx on public.users_profile (sort_order);
create index client_assignments_user_idx on public.client_assignments (user_id);
create index task_owners_user_idx on public.task_owners (user_id);
create index client_portal_users_auth_idx on public.client_portal_users (auth_user_id);
create index client_portal_users_email_idx on public.client_portal_users (email);
create index member_tasks_owner_idx on public.member_tasks (owner_id, due_date);
create index evidence_links_entry_idx on public.evidence_links (tracker_entry_id);
create index evidence_links_member_task_idx on public.evidence_links (member_task_id);
create index evidence_links_status_idx on public.evidence_links (http_status);
create index weekly_links_week_idx on public.weekly_links (week_id, sort_order);
create index client_reports_client_idx on public.client_reports (client_id, month_date desc);
create index weekly_messages_week_idx on public.weekly_messages (week_start);
create index chat_members_user_idx on public.chat_members (user_id);
create index chat_messages_channel_idx on public.chat_messages (channel_id, created_at desc);
create index activity_log_entity_idx on public.activity_log (entity_type, entity_id, created_at desc);
create index activity_log_created_idx on public.activity_log (created_at desc);
-- Task drawer: evidence link activity for one Tracker cell.
create index activity_log_evidence_entry_idx on public.activity_log
  ((coalesce(after ->> 'tracker_entry_id', before ->> 'tracker_entry_id')))
  where entity_type = 'evidence_links';
create index blockers_client_idx on public.blockers (client_id);
create index job_runs_key_idx on public.job_runs (job_key, started_at desc);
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
-- Client names are unique, ignoring case, among active clients (item 11).
create unique index if not exists clients_name_unique_idx on public.clients (lower(btrim(name))) where archived_at is null;


-- ---------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------
-- Team list without the encrypted password column.
create view public.team_public with (security_invoker = true) as
select id, name, short_name, role, function, work_email, is_lead, can_edit_weekly_links,
       weekly_tab, chat_sound, avatar_color, sort_order, is_active, created_at, updated_at
from public.users_profile;

-- Phases are derived from tasks_master (phase codes repeat, always group by phase_seq).
create view public.phases_v with (security_invoker = true) as
select phase_seq, phase_code, phase_name,
       phase_code || ' · ' || phase_name as phase_label,
       count(*)::int as task_count
from public.tasks_master
where archived_at is null
group by phase_seq, phase_code, phase_name;

-- ---------------------------------------------------------------------
-- Helper functions (security definer, stable)
-- ---------------------------------------------------------------------
-- Link state: only 404 and 410 mean a proof link is really gone. Every other
-- non-2xx code (403, 429, 5xx, 0 no reply) means the site refused our server.
create or replace function public.link_is_broken(p_code int)
returns boolean language sql immutable as $$
  select coalesce(p_code in (404, 410), false)
$$;

create or replace function public.today_ist()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- True for the service role (server code) and for direct database sessions
-- such as the Supabase SQL editor, which carry no request JWT at all.
create or replace function public.is_backend()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role'
$$;

create or replace function public.my_profile_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.users_profile p where p.id = auth.uid() and p.is_active
$$;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users_profile p where p.id = auth.uid() and p.is_active)
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users_profile p where p.id = auth.uid() and p.is_active and p.role = 'admin')
$$;

create or replace function public.is_lead()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users_profile p where p.id = auth.uid() and p.is_active and p.is_lead)
$$;

create or replace function public.can_edit_weekly_links()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.users_profile p
    where p.id = auth.uid() and p.is_active and (p.role = 'admin' or p.can_edit_weekly_links)
  )
$$;

create or replace function public.is_assigned(p_client_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.client_assignments a
    join public.users_profile p on p.id = a.user_id and p.is_active
    where a.client_id = p_client_id and a.user_id = auth.uid()
  )
$$;

create or replace function public.owns_task(p_task_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.task_owners o where o.task_id = p_task_id and o.user_id = auth.uid())
$$;

create or replace function public.is_chat_member(p_channel_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.chat_members m
    join public.users_profile p on p.id = m.user_id and p.is_active
    where m.channel_id = p_channel_id and m.user_id = auth.uid()
  )
$$;

create or replace function public.portal_client_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.client_id
  from public.client_portal_users u
  join public.clients c on c.id = u.client_id and c.archived_at is null
  where u.auth_user_id = auth.uid()
    and not exists (select 1 from public.users_profile p where p.id = auth.uid())
  order by u.id
  limit 1
$$;

-- A task needs no lead approval when every owner is an Admin (for example tasks owned only by Admin).
create or replace function public.task_skips_lead_approval(p_task_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.task_owners o where o.task_id = p_task_id)
     and not exists (
       select 1 from public.task_owners o
       join public.users_profile p on p.id = o.user_id
       where o.task_id = p_task_id and p.role <> 'admin'
     )
$$;

create or replace function public.try_uuid(p_text text)
returns uuid language plpgsql immutable set search_path = '' as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end
$$;

-- ---------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create trigger users_profile_updated_at before update on public.users_profile for each row execute function public.set_updated_at();
create trigger clients_updated_at before update on public.clients for each row execute function public.set_updated_at();
create trigger tasks_master_updated_at before update on public.tasks_master for each row execute function public.set_updated_at();
create trigger tracker_entries_updated_at before update on public.tracker_entries for each row execute function public.set_updated_at();
create trigger weekly_links_updated_at before update on public.weekly_links for each row execute function public.set_updated_at();
create trigger app_settings_updated_at before update on public.app_settings for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Business rules (spec 5.3)
-- ---------------------------------------------------------------------

-- 1. A new client gets one tracker entry per active task.
create or replace function public.create_entries_for_client()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.archived_at is not null then
    return new;
  end if;
  insert into public.tracker_entries (client_id, task_id, start_date, due_date, client_visible)
  select new.id, t.id, new.onboarding_date + t.offset_days, new.onboarding_date + t.offset_end_days, t.client_visible
  from public.tasks_master t
  where t.archived_at is null
  on conflict (client_id, task_id) do nothing;
  return new;
end
$$;

create trigger clients_create_entries after insert on public.clients
for each row execute function public.create_entries_for_client();
create trigger clients_unarchive_entries after update of archived_at on public.clients
for each row when (old.archived_at is not null and new.archived_at is null)
execute function public.create_entries_for_client();

-- 2. A new task gets one tracker entry per active client.
create or replace function public.create_entries_for_task()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.archived_at is not null then
    return new;
  end if;
  insert into public.tracker_entries (client_id, task_id, start_date, due_date, client_visible)
  select c.id, new.id, c.onboarding_date + new.offset_days, c.onboarding_date + new.offset_end_days, new.client_visible
  from public.clients c
  where c.archived_at is null
  on conflict (client_id, task_id) do nothing;
  return new;
end
$$;

create trigger tasks_create_entries after insert on public.tasks_master
for each row execute function public.create_entries_for_task();
create trigger tasks_unarchive_entries after update of archived_at on public.tasks_master
for each row when (old.archived_at is not null and new.archived_at is null)
execute function public.create_entries_for_task();

-- 3. Changing onboarding_date or task offsets recomputes the date windows.
create or replace function public.recompute_dates_for_client()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.tracker_entries e
     set start_date = new.onboarding_date + t.offset_days,
         due_date = new.onboarding_date + t.offset_end_days
    from public.tasks_master t
   where e.client_id = new.id and t.id = e.task_id;
  return new;
end
$$;

create trigger clients_recompute_dates after update of onboarding_date on public.clients
for each row when (old.onboarding_date is distinct from new.onboarding_date)
execute function public.recompute_dates_for_client();

create or replace function public.recompute_dates_for_task()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.tracker_entries e
     set start_date = c.onboarding_date + new.offset_days,
         due_date = c.onboarding_date + new.offset_end_days
    from public.clients c
   where e.task_id = new.id and c.id = e.client_id;
  return new;
end
$$;

create trigger tasks_recompute_dates after update of offset_days, offset_end_days on public.tasks_master
for each row when (old.offset_days is distinct from new.offset_days or old.offset_end_days is distinct from new.offset_end_days)
execute function public.recompute_dates_for_task();

-- 4. Approvals on tracker entries: Admin approval requires lead approval
--    (except tasks owned only by Admins) and marks the Tracker cell Done.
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

create trigger tracker_entries_approvals before update on public.tracker_entries
for each row execute function public.enforce_tracker_approvals();

-- Same rule for a member's own weekly tasks. Approvals there change only through
-- an Admin or the set_member_task_lead_approval RPC.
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

create trigger member_tasks_rules before insert or update on public.member_tasks
for each row execute function public.enforce_member_task_rules();

-- 5. users_profile guards: members may change only their own chat_sound,
--    and the last active Admin can never be removed.
create or replace function public.guard_users_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_other_admins int;
begin
  if tg_op = 'UPDATE' and not public.is_admin() and not public.is_backend() then
    if new.id <> auth.uid()
       or (to_jsonb(new) - 'chat_sound' - 'updated_at') is distinct from (to_jsonb(old) - 'chat_sound' - 'updated_at') then
      raise exception 'You can only change your own chat sound setting.' using errcode = 'insufficient_privilege';
    end if;
  end if;

  if old.role = 'admin' and old.is_active
     and (tg_op = 'DELETE' or new.role <> 'admin' or not new.is_active) then
    select count(*) into v_other_admins
      from public.users_profile p
     where p.role = 'admin' and p.is_active and p.id <> old.id;
    if v_other_admins = 0 then
      raise exception 'Cadence needs at least one Admin. Make someone else Admin first.' using errcode = 'check_violation';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

create trigger users_profile_guard before update or delete on public.users_profile
for each row execute function public.guard_users_profile();

-- 5b. Evidence links: the HTTP check result is written by the server after
--     it checks the URL (service role) or by an Admin. Anyone else inserting a
--     link gets an unchecked link, so a status of 200 can never be faked.
create or replace function public.guard_evidence_links()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() and not public.is_backend() then
    new.http_status := null;
    new.last_checked_at := null;
    new.added_by := public.my_profile_id();
  end if;
  return new;
end
$$;

create trigger evidence_links_guard before insert on public.evidence_links
for each row execute function public.guard_evidence_links();

-- 5c. Chat messages: an edit changes the text only (QA item 32).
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

create trigger chat_messages_edit_guard before update on public.chat_messages
for each row execute function public.guard_chat_message_edit();

-- 6. Activity log: every mutation on business tables writes one row.
--    Rows created or changed by another trigger (for example the 309 entries
--    created for a new client) are covered by the parent row's log entry.
--    Secret columns are never copied into the log.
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

do $$
declare
  t text;
begin
  foreach t in array array[
    'users_profile', 'clients', 'client_portal_users', 'client_assignments', 'tasks_master', 'task_owners',
    'tracker_entries', 'member_tasks', 'evidence_links', 'weekly_link_weeks', 'weekly_links',
    'client_reports', 'weekly_messages', 'chat_channels', 'blockers', 'playbook_entries', 'app_settings'
  ] loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function public.log_mutation()',
      t || '_activity_log', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- RPCs (security definer; each checks authority itself)
-- ---------------------------------------------------------------------

-- Lead approval on a Tracker entry: Admin, or a lead assigned to the client.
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

-- Tracker grid in one round trip (phase 2). Returns every active task in
-- column order and, per client, two strings with one character per task in
-- that same order:
--   s: status   D = Done, U = Due, N = NA, . = not marked
--   p: proof    1 = at least one evidence link, 0 = none
--   v: client-visible 1 or 0
-- Security invoker: RLS still applies to every row read.
create or replace function public.tracker_grid()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_tasks jsonb;
  v_clients jsonb;
begin
  if not public.is_staff() then
    raise exception 'Only Pixelizt team members can open the Tracker.' using errcode = 'insufficient_privilege';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'code', t.task_code, 'phaseSeq', t.phase_seq, 'phaseCode', t.phase_code,
           'phaseName', t.phase_name, 'title', t.title, 'owner', t.owner_label, 'when', t.when_rule,
           'start', t.offset_days, 'end', t.offset_end_days,
           'owners', coalesce((select jsonb_agg(o.user_id) from public.task_owners o where o.task_id = t.id), '[]'::jsonb))
         order by t.phase_seq, t.sort_order), '[]'::jsonb)
    into v_tasks
    from public.tasks_master t
   where t.archived_at is null;

  with ev as (
    select distinct tracker_entry_id from public.evidence_links where tracker_entry_id is not null
  ), cells as (
    select c.id as client_id,
           string_agg(case e.status when 'Done' then 'D' when 'Due' then 'U' when 'NA' then 'N' else '.' end,
                      '' order by t.phase_seq, t.sort_order) as s,
           string_agg(case when ev.tracker_entry_id is null then '0' else '1' end,
                      '' order by t.phase_seq, t.sort_order) as p,
           string_agg(case when coalesce(e.client_visible, false) then '1' else '0' end,
                      '' order by t.phase_seq, t.sort_order) as v
      from public.clients c
      cross join public.tasks_master t
      left join public.tracker_entries e on e.client_id = c.id and e.task_id = t.id
      left join ev on ev.tracker_entry_id = e.id
     where c.archived_at is null and t.archived_at is null
     group by c.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'code', c.client_code, 'name', c.name, 'onboarding', c.onboarding_date,
           's', coalesce(x.s, ''), 'p', coalesce(x.p, ''), 'v', coalesce(x.v, ''))
         order by c.sort_order), '[]'::jsonb)
    into v_clients
    from public.clients c
    left join cells x on x.client_id = c.id
   where c.archived_at is null;

  return jsonb_build_object('tasks', v_tasks, 'clients', v_clients, 'today', public.today_ist());
end
$$;

-- Everything the task drawer shows for one Tracker cell, in one round trip:
-- the entry, its client and task (with owners), evidence links and the
-- activity (audit lines and comments, newest first). Security invoker.
-- One round trip for what an action needs to check permissions on a Tracker
-- cell: its client, its task and the task owners. Runs as the caller (RLS applies).
create or replace function public.entry_ref(p_entry_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'clientId', e.client_id, 'taskId', e.task_id,
    'ownerIds', coalesce((select jsonb_agg(o.user_id) from public.task_owners o where o.task_id = e.task_id), '[]'::jsonb))
  from public.tracker_entries e
  where e.id = p_entry_id
$$;

create or replace function public.entry_detail(p_client_id uuid, p_task_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_entry public.tracker_entries;
  v_result jsonb;
begin
  if not public.is_staff() then
    raise exception 'Only Pixelizt team members can open the Tracker.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_entry from public.tracker_entries where client_id = p_client_id and task_id = p_task_id;
  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'entry', jsonb_build_object(
      'id', v_entry.id, 'clientId', v_entry.client_id, 'taskId', v_entry.task_id,
      'status', v_entry.status, 'leadApproval', v_entry.lead_approval, 'adminApproval', v_entry.admin_approval,
      'leadApprovedBy', (select p.short_name from public.users_profile p where p.id = v_entry.lead_approved_by),
      'adminApprovedBy', (select p.short_name from public.users_profile p where p.id = v_entry.admin_approved_by),
      'notes', v_entry.notes, 'clientVisible', v_entry.client_visible,
      'startDate', v_entry.start_date, 'dueDate', v_entry.due_date, 'updatedAt', v_entry.updated_at),
    'client', (select jsonb_build_object('id', c.id, 'code', c.client_code, 'name', c.name)
                 from public.clients c where c.id = v_entry.client_id),
    'task', (select jsonb_build_object(
               'id', t.id, 'code', t.task_code, 'title', t.title, 'phaseCode', t.phase_code,
               'phaseName', t.phase_name, 'owner', t.owner_label, 'when', t.when_rule,
               'skipsLead', public.task_skips_lead_approval(t.id),
               'owners', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'short', p.short_name, 'color', p.avatar_color) order by p.sort_order)
                   from public.task_owners o join public.users_profile p on p.id = o.user_id
                  where o.task_id = t.id), '[]'::jsonb))
               from public.tasks_master t where t.id = v_entry.task_id),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'url', l.url, 'httpStatus', l.http_status, 'lastCheckedAt', l.last_checked_at,
               'addedBy', l.added_by, 'addedByName', p.short_name, 'createdAt', l.created_at) order by l.created_at)
        from public.evidence_links l left join public.users_profile p on p.id = l.added_by
       where l.tracker_entry_id = v_entry.id), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'actor', p.short_name, 'actorColor', p.avatar_color, 'entityType', a.entity_type,
               'action', a.action, 'before', a.before, 'after', a.after, 'message', a.message,
               'createdAt', a.created_at) order by a.created_at desc, a.id desc)
        from (
          select * from public.activity_log
           where (entity_type = 'tracker_entries' and entity_id = v_entry.id::text)
              or (entity_type = 'evidence_links'
                  and coalesce(after ->> 'tracker_entry_id', before ->> 'tracker_entry_id') = v_entry.id::text)
           order by created_at desc, id desc
           limit 100
        ) a
        left join public.users_profile p on p.id = a.actor_id), '[]'::jsonb)
  ) into v_result;
  return v_result;
end
$$;

-- Weekly table for one tab (one or more members) and one month (phase 3).
-- Rows: Tracker cells whose task is owned by a tab member on a client
-- assigned to that member, plus the members' own tasks. NA cells are left
-- out (spec 5.3). A cell carried over by the weekend job moves one week
-- later per carry (due_date + 7 x carried_over_count). Security invoker.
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

-- Assigned projects panel: every active client with whether it is assigned
-- to the member and how many of the member's cells there are still open
-- (started, not Done, not NA).
create or replace function public.assigned_projects(p_user_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'code', c.client_code, 'name', c.name, 'type', c.client_type,
           'assigned', exists (select 1 from public.client_assignments a where a.client_id = c.id and a.user_id = p_user_id),
           'open', (select count(*) from public.tracker_entries e
                     join public.task_owners o on o.task_id = e.task_id and o.user_id = p_user_id
                    where e.client_id = c.id and e.start_date <= public.today_ist()
                      and e.status is distinct from 'Done' and e.status is distinct from 'NA'))
         order by c.sort_order), '[]'::jsonb)
    from public.clients c
   where c.archived_at is null and public.is_staff()
$$;

-- Lead approval on a member's own weekly task.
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

-- Store the display copy of a staff password (encrypted with PASSWORD_DISPLAY_KEY,
-- which the server passes in and never stores). Admin or service role only.
create or replace function public.admin_set_password_display(p_user_id uuid, p_password text, p_key text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_backend()) then
    raise exception 'Only an Admin can change passwords.' using errcode = 'insufficient_privilege';
  end if;
  if length(coalesce(p_password, '')) < 8 then
    raise exception 'Passwords need at least 8 characters.' using errcode = 'check_violation';
  end if;
  if length(coalesce(p_key, '')) < 16 then
    raise exception 'PASSWORD_DISPLAY_KEY is missing or too short.' using errcode = 'invalid_parameter_value';
  end if;
  update public.users_profile
     set password_display_encrypted_for_admin_handoff = extensions.pgp_sym_encrypt(p_password, p_key)
   where id = p_user_id;
  if not found then
    raise exception 'Team member not found.' using errcode = 'no_data_found';
  end if;
end
$$;

-- Reveal or copy a staff password. Admin only; every call is logged.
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

-- Manage: reorder rows by writing sort_order 1..n in the given order, in one
-- statement (one transaction). Only rows whose position changed are written,
-- which keeps Realtime traffic small. Admin only; RLS applies as well.
create or replace function public.reorder_rows(p_kind text, p_ids uuid[])
returns int language plpgsql security invoker set search_path = '' as $$
declare
  v_count int;
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can reorder rows.' using errcode = 'insufficient_privilege';
  end if;
  if p_kind = 'clients' then
    update public.clients c set sort_order = o.n
      from unnest(p_ids) with ordinality as o (id, n)
     where c.id = o.id and c.sort_order is distinct from o.n;
  elsif p_kind = 'tasks' then
    update public.tasks_master t set sort_order = o.n
      from unnest(p_ids) with ordinality as o (id, n)
     where t.id = o.id and t.sort_order is distinct from o.n;
  elsif p_kind = 'team' then
    update public.users_profile u set sort_order = o.n
      from unnest(p_ids) with ordinality as o (id, n)
     where u.id = o.id and u.sort_order is distinct from o.n;
  else
    raise exception 'Unknown list.' using errcode = 'invalid_parameter_value';
  end if;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- Manage: replace a task's owners from its owner label ("Member 4 / Member 5").
-- Names are matched to short names; unknown names are refused.
create or replace function public.set_task_owners(p_task_id uuid, p_label text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_names text[];
  v_ids uuid[];
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can change task owners.' using errcode = 'insufficient_privilege';
  end if;
  select array_agg(btrim(n)) into v_names
    from unnest(regexp_split_to_array(coalesce(p_label, ''), '\s*[/,&]\s*')) n
   where btrim(n) <> '';
  if v_names is null then
    raise exception 'Name at least one owner.' using errcode = 'check_violation';
  end if;
  select array_agg(p.id) into v_ids
    from public.users_profile p
   where lower(p.short_name) = any (select lower(x) from unnest(v_names) x) and p.is_active;
  if coalesce(array_length(v_ids, 1), 0) <> array_length(v_names, 1) then
    raise exception 'Use team short names separated by "/", for example "Member 4 / Member 5".' using errcode = 'check_violation';
  end if;
  update public.tasks_master set owner_label = array_to_string(v_names, ' / ') where id = p_task_id;
  delete from public.task_owners where task_id = p_task_id and user_id <> all (v_ids);
  insert into public.task_owners (task_id, user_id)
  select p_task_id, unnest(v_ids)
  on conflict do nothing;
end
$$;

-- Stamp done_at when a cell becomes Done; clear it when it stops being Done.
create or replace function public.stamp_done_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'Done' and (tg_op = 'INSERT' or old.status is distinct from 'Done') then
    new.done_at := now();
  elsif new.status is distinct from 'Done' then
    new.done_at := null;
  end if;
  return new;
end
$$;

create trigger tracker_entries_done_at before insert or update of status on public.tracker_entries
for each row execute function public.stamp_done_at();

-- Monday of the IST week that contains p_day.
create or replace function public.week_start_ist(p_day date default null)
returns date language sql stable set search_path = '' as $$
  select (coalesce(p_day, public.today_ist()) - ((extract(isodow from coalesce(p_day, public.today_ist()))::int - 1)))::date
$$;

-- Client 360 (spec 3.6): everything the page shows for one client, in one call.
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
$$;

-- The four checks behind a weekly message (spec 7), for one client and one week:
-- (1) Tracker tasks marked Done in the week, (2) their weekly table approvals,
-- (3) proof links (200s kept, others counted and left out), (4) the latest
-- report the client can see. Admin only.
create or replace function public.weekly_message_facts(p_client_id uuid, p_week_start date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_from timestamptz := p_week_start::timestamp at time zone 'Asia/Kolkata';
  v_to timestamptz := (p_week_start + 7)::timestamp at time zone 'Asia/Kolkata';
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can generate weekly messages.' using errcode = 'insufficient_privilege';
  end if;
  select jsonb_build_object(
    'client', jsonb_build_object('id', c.id, 'code', c.client_code, 'name', c.name),
    'weekStart', p_week_start,
    'weekEnd', p_week_start + 6,
    'done', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', t.title, 'taskCode', t.task_code, 'clientVisible', e.client_visible,
               'lead', e.lead_approval, 'admin', e.admin_approval, 'skipsLead', public.task_skips_lead_approval(t.id),
               'links', coalesce((select jsonb_agg(jsonb_build_object('url', l.url, 'http', l.http_status) order by l.created_at)
                                    from public.evidence_links l where l.tracker_entry_id = e.id), '[]'::jsonb))
             order by e.done_at)
        from public.tracker_entries e join public.tasks_master t on t.id = e.task_id
       where e.client_id = c.id and e.status = 'Done' and e.done_at >= v_from and e.done_at < v_to), '[]'::jsonb),
    'report', (
      select jsonb_build_object('month', r.month_label, 'type', r.report_type, 'status', r.status)
        from public.client_reports r
       where r.client_id = c.id and not r.hidden_from_client and r.status in ('Ready', 'Sent')
       order by r.month_date desc, r.uploaded_at desc limit 1),
    'latestReport', (
      select jsonb_build_object('month', r.month_label, 'status', r.status, 'hidden', r.hidden_from_client)
        from public.client_reports r where r.client_id = c.id
       order by r.month_date desc, r.uploaded_at desc limit 1)
  ) into v_result
  from public.clients c where c.id = p_client_id;
  return v_result;
end
$$;

-- Weekly Messages tab: every client with how many tasks were Done this week
-- and the message status for that week.
create or replace function public.weekly_messages_overview(p_week_start date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'code', c.client_code, 'name', c.name,
           'doneThisWeek', (select count(*) from public.tracker_entries e
                             where e.client_id = c.id and e.status = 'Done'
                               and e.done_at >= (p_week_start::timestamp at time zone 'Asia/Kolkata')
                               and e.done_at < ((p_week_start + 7)::timestamp at time zone 'Asia/Kolkata')),
           'status', coalesce((select m.status from public.weekly_messages m where m.client_id = c.id and m.week_start = p_week_start), 'Not generated'))
         order by c.sort_order), '[]'::jsonb)
    from public.clients c
   where c.archived_at is null and public.is_staff()
$$;

-- Unread chat messages for the signed-in user (sidebar badge).
create or replace function public.my_unread_count()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int
  from public.chat_messages m
  join public.chat_members cm on cm.channel_id = m.channel_id and cm.user_id = auth.uid()
  where m.sender_id <> auth.uid() and m.created_at > cm.last_read_at
$$;

create or replace function public.mark_channel_read(p_channel_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.chat_members set last_read_at = now()
   where channel_id = p_channel_id and user_id = auth.uid();
end
$$;

-- Create a chat group. The creator is always a member.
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

-- Open (or reuse) a direct message channel with one teammate.
create or replace function public.open_dm(p_other_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := public.my_profile_id();
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in to send direct messages.' using errcode = 'insufficient_privilege';
  end if;
  if p_other_id = v_me or not exists (select 1 from public.users_profile where id = p_other_id and is_active) then
    raise exception 'Pick an active teammate.' using errcode = 'check_violation';
  end if;
  select c.id into v_id
    from public.chat_channels c
   where c.is_dm
     and exists (select 1 from public.chat_members m where m.channel_id = c.id and m.user_id = v_me)
     and exists (select 1 from public.chat_members m where m.channel_id = c.id and m.user_id = p_other_id)
     and (select count(*) from public.chat_members m where m.channel_id = c.id) = 2
   limit 1;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.chat_channels (name, is_dm, is_group, created_by) values (null, true, false, v_me) returning id into v_id;
  insert into public.chat_members (channel_id, user_id) values (v_id, v_me), (v_id, p_other_id);
  return v_id;
end
$$;

-- ---------------------------------------------------------------------
-- Client portal sign-in (spec 6: email OTP, 10 minute codes, 5 tries,
-- 3 codes per 15 minutes). Only the server (service role) reads or writes.
-- ---------------------------------------------------------------------
create table public.portal_auth_attempts (
  id bigint generated always as identity primary key,
  email text not null,
  kind text not null check (kind in ('send', 'verify_fail', 'verify_ok')),
  ip text,
  created_at timestamptz not null default now()
);
create index portal_auth_attempts_email_idx on public.portal_auth_attempts (email, created_at desc);

-- Keeps client_portal_users in step with clients.portal_email, so editing
-- the portal email in Manage changes who can sign in to that portal.
create or replace function public.sync_portal_email()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_email text := nullif(lower(btrim(coalesce(new.portal_email, ''))), '');
begin
  if tg_op = 'UPDATE' and new.portal_email is not distinct from old.portal_email then
    return new;
  end if;
  delete from public.client_portal_users
   where client_id = new.id and (v_email is null or email <> v_email);
  if v_email is not null and position('@' in v_email) > 1 then
    insert into public.client_portal_users (client_id, email)
    values (new.id, v_email)
    on conflict (client_id, email) do nothing;
  end if;
  return new;
end
$$;

create trigger clients_sync_portal_email
  after insert or update of portal_email on public.clients
  for each row execute function public.sync_portal_email();

-- Backfill for databases that had portal emails before this trigger existed.
insert into public.client_portal_users (client_id, email)
select c.id, lower(btrim(c.portal_email))
from public.clients c
where nullif(btrim(coalesce(c.portal_email, '')), '') is not null and position('@' in c.portal_email) > 1
on conflict (client_id, email) do nothing;

-- The auth user id for an email, so the server can link a portal user that
-- already has an auth account. Service role only.
create or replace function public.auth_user_id_by_email(p_email text)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1
$$;

-- Everything one client's portal shows, read by the server after it has
-- resolved the client from the signed-in portal user (or a staff preview).
-- Only client-visible cells. Service role only.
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

-- ---------------------------------------------------------------------
-- Team chat: unread counts per channel for the signed-in user (spec 3.5).
-- ---------------------------------------------------------------------
create or replace function public.my_channel_unreads()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(x.channel_id, x.n), '{}'::jsonb)
  from (
    select m.channel_id, count(*)::int as n
    from public.chat_messages m
    join public.chat_members cm on cm.channel_id = m.channel_id and cm.user_id = auth.uid()
    where m.sender_id <> auth.uid() and m.created_at > cm.last_read_at
    group by m.channel_id
  ) x
$$;

-- ---------------------------------------------------------------------
-- Today (spec 3.1, Admin): approvals, overdue, workload, broken links,
-- blockers. Security invoker, so RLS applies; Admin only.
-- ---------------------------------------------------------------------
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
$$;

-- ---------------------------------------------------------------------
-- Scheduled job helpers (spec 8). Service role only (see policies.sql).
-- ---------------------------------------------------------------------
-- Open weekly-table tasks per member whose deadline is p_day.
create or replace function public.job_due_counts(p_day date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.short_name, 'n', x.n) order by p.sort_order), '[]'::jsonb)
  from public.users_profile p
  cross join lateral (
    select (
      select count(*) from public.tracker_entries e
        join public.task_owners o on o.task_id = e.task_id and o.user_id = p.id
        join public.client_assignments a on a.client_id = e.client_id and a.user_id = p.id
        join public.clients c on c.id = e.client_id and c.archived_at is null
        join public.tasks_master t on t.id = e.task_id and t.archived_at is null
       where (e.status is null or e.status = 'Due') and e.admin_approval is distinct from 'Approved'
         and (e.due_date + 7 * e.carried_over_count) = p_day)
      + (select count(*) from public.member_tasks m
          where m.owner_id = p.id and m.admin_approval is distinct from 'Approved' and m.due_date = p_day) as n
  ) x
  where p.is_active
$$;

-- Week-end carry over: unapproved weekly-table work whose deadline fell in
-- the week that just ended (p_from exclusive, p_to inclusive) moves to the
-- next week. Tracker cells keep their dates and count the carry; own tasks
-- move their deadline by 7 days.
create or replace function public.job_weekend_carry(p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entries int;
  v_own int;
begin
  update public.tracker_entries e
     set carried_over_count = e.carried_over_count + 1
   where e.admin_approval is distinct from 'Approved'
     and e.status is distinct from 'NA'
     and (e.due_date + 7 * e.carried_over_count) > p_from
     and (e.due_date + 7 * e.carried_over_count) <= p_to
     and exists (select 1 from public.task_owners o
                   join public.client_assignments a on a.user_id = o.user_id and a.client_id = e.client_id
                  where o.task_id = e.task_id)
     and exists (select 1 from public.clients c where c.id = e.client_id and c.archived_at is null);
  get diagnostics v_entries = row_count;
  update public.member_tasks m
     set due_date = m.due_date + 7
   where m.admin_approval is distinct from 'Approved'
     and m.due_date > p_from and m.due_date <= p_to;
  get diagnostics v_own = row_count;
  return jsonb_build_object('trackerCells', v_entries, 'ownTasks', v_own);
end
$$;

-- ---------------------------------------------------------------------
-- Trigger functions are never called by clients. Revoking execute keeps them out of the
-- API (already applied in production; safe to run again).
-- ---------------------------------------------------------------------
revoke execute on function public.enforce_member_task_rules() from public, anon, authenticated;
revoke execute on function public.enforce_tracker_approvals() from public, anon, authenticated;
revoke execute on function public.guard_chat_message_edit() from public, anon, authenticated;
revoke execute on function public.guard_users_profile() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Every active team member is in #general (QA round 8). Also run by migrations/004.
-- ---------------------------------------------------------------------

create or replace function public.join_general_channel()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_active and (tg_op = 'INSERT' or not coalesce(old.is_active, false)) then
    insert into public.chat_members (channel_id, user_id)
    select c.id, new.id from public.chat_channels c
     where c.name = 'general' and not c.is_dm
    on conflict do nothing;
  end if;
  return new;
end
$$;
revoke execute on function public.join_general_channel() from public, anon, authenticated;

drop trigger if exists users_profile_join_general on public.users_profile;
create trigger users_profile_join_general
  after insert or update of is_active on public.users_profile
  for each row execute function public.join_general_channel();

insert into public.chat_members (channel_id, user_id)
select c.id, p.id from public.chat_channels c cross join public.users_profile p
 where c.name = 'general' and not c.is_dm and p.is_active
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Client services (QA round 8b). Also run by migrations/005.
-- ---------------------------------------------------------------------

alter table public.clients add column if not exists services text[] not null default '{}';

alter table public.clients drop constraint if exists clients_services_allowed;
alter table public.clients add constraint clients_services_allowed check (
  services <@ array[
    'Website', 'Website SEO', 'Google SEO', 'Meta Ads', 'Google Ads',
    'Review Consultation', 'Walk-in consultation', 'Influencer guidance consultation'
  ]::text[]
);

-- ---------------------------------------------------------------------
-- QA round 9
-- ---------------------------------------------------------------------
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

-- =====================================================================
-- Round 10: Hiring (also supabase/migrations/007_hiring.sql)
-- =====================================================================
-- Round 10: Hiring (internal ATS). Idempotent: safe to run twice.
-- Salary figures live in candidate_comp (not candidates) so RLS can hide them from interviewers;
-- the view candidates_safe joins them back for people who may see them.

create extension if not exists citext with schema public;

create table if not exists public.hiring_departments (id uuid primary key default gen_random_uuid(), name text not null unique);

create table if not exists public.hiring_settings (
  id int primary key default 1 check (id = 1),
  company_name text not null default 'Our company',
  retention_months int not null default 12 check (retention_months between 1 and 120),
  rejection_delay_hours int not null default 24 check (rejection_delay_hours between 0 and 168),
  offer_template text not null default '',
  offer_validity_days int not null default 7,
  stage_template jsonb not null default '[{"name":"Applied","kind":"applied"},{"name":"Screen","kind":"screen"},{"name":"Interview","kind":"interview"},{"name":"Assignment","kind":"assignment"},{"name":"Offer","kind":"offer"},{"name":"Hired","kind":"hired"},{"name":"Rejected","kind":"rejected"}]'::jsonb,
  updated_by uuid references public.users_profile(id),
  updated_at timestamptz not null default now()
);
insert into public.hiring_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.job_openings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  department_id uuid references public.hiring_departments(id),
  location text,
  employment_type text check (employment_type in ('Full-time','Part-time','Intern','Contract')),
  hiring_manager_id uuid references public.users_profile(id),
  headcount int not null default 1 check (headcount >= 1),
  status text not null default 'Open' check (status in ('Draft','Open','On hold','Closed')),
  description text,
  created_by uuid references public.users_profile(id), created_at timestamptz not null default now(), closed_at timestamptz
);
-- The salary band lives apart from the opening, so RLS can keep it from interviewers.
create table if not exists public.opening_comp (
  opening_id uuid primary key references public.job_openings(id) on delete cascade,
  salary_min int, salary_max int, currency text not null default 'INR'
);
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_openings' and column_name = 'salary_min') then
    insert into public.opening_comp (opening_id, salary_min, salary_max, currency)
      select id, salary_min, salary_max, coalesce(currency, 'INR') from public.job_openings where salary_min is not null or salary_max is not null
      on conflict (opening_id) do nothing;
    alter table public.job_openings drop column salary_min, drop column salary_max, drop column currency;
  end if;
end
$$;


create table if not exists public.scorecard_templates (
  id uuid primary key default gen_random_uuid(), name text not null unique, criteria jsonb not null
);

create table if not exists public.opening_stages (
  id uuid primary key default gen_random_uuid(),
  opening_id uuid not null references public.job_openings(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('applied','screen','interview','assignment','offer','hired','rejected')),
  sort_order int not null,
  scorecard_template_id uuid references public.scorecard_templates(id),
  sla_days int,
  unique (opening_id, name)
);

create table if not exists public.opening_team (
  opening_id uuid references public.job_openings(id) on delete cascade,
  user_id uuid references public.users_profile(id),
  role text check (role in ('hiring_manager','interviewer','coordinator')),
  primary key (opening_id, user_id, role)
);

create table if not exists public.candidates (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email public.citext, phone text, phone_norm text, location text,
  current_company text, current_title text, experience_years numeric, notice_period_days int,
  linkedin_url text, portfolio_url text,
  resume_path text,
  source text, source_detail text, tags text[] not null default '{}',
  consent_at timestamptz, consent_source text,
  retain_until date,
  anonymised_at timestamptz,
  import_batch_id uuid,
  created_by uuid references public.users_profile(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists candidates_email_uq on public.candidates (lower(email::text)) where email is not null and anonymised_at is null;
create index if not exists candidates_phone_idx on public.candidates (phone_norm) where phone_norm is not null;

create table if not exists public.candidate_comp (
  candidate_id uuid primary key references public.candidates(id) on delete cascade,
  expected_ctc int, current_ctc int
);

create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(), opening_id uuid references public.job_openings(id),
  source text check (source in ('csv','google_sheet')), source_ref text, mapping jsonb not null,
  total int, created int, merged int, skipped int, errors jsonb, created_by uuid, created_at timestamptz not null default now(),
  undone_at timestamptz
);

create table if not exists public.applications (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references public.candidates(id) on delete cascade,
  opening_id uuid not null references public.job_openings(id) on delete cascade,
  stage_id uuid not null references public.opening_stages(id),
  status text not null default 'Active' check (status in ('Active','Rejected','Withdrawn','Hired')),
  reject_reason text, rejected_at timestamptz, hired_at timestamptz,
  applied_at timestamptz not null default now(), stage_entered_at timestamptz not null default now(),
  import_batch_id uuid, owner_id uuid references public.users_profile(id),
  unique (candidate_id, opening_id)
);
create index if not exists applications_opening_idx on public.applications (opening_id, stage_id);

create table if not exists public.application_events (
  id bigserial primary key,
  application_id uuid references public.applications(id) on delete cascade,
  kind text not null,
  from_stage uuid, to_stage uuid, payload jsonb,
  actor_id uuid references public.users_profile(id), created_at timestamptz not null default now()
);
create index if not exists application_events_app_idx on public.application_events (application_id, created_at);

create table if not exists public.candidate_notes (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid references public.candidates(id) on delete cascade,
  body text not null, visibility text not null default 'team' check (visibility in ('team','admin')),
  author_id uuid references public.users_profile(id), created_at timestamptz not null default now()
);

create table if not exists public.interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  stage_id uuid references public.opening_stages(id),
  starts_at timestamptz not null, duration_min int not null default 45, timezone text not null default 'Asia/Kolkata',
  mode text check (mode in ('Video','Phone','In person')), location_or_link text,
  status text not null default 'Scheduled' check (status in ('Scheduled','Rescheduled','Completed','No show','Cancelled')),
  ics_uid text not null, sequence int not null default 0,
  created_by uuid, created_at timestamptz not null default now()
);
create table if not exists public.interview_panel (
  interview_id uuid references public.interviews(id) on delete cascade,
  user_id uuid references public.users_profile(id),
  primary key (interview_id, user_id)
);
create table if not exists public.scorecards (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null references public.interviews(id) on delete cascade,
  interviewer_id uuid not null references public.users_profile(id),
  ratings jsonb not null default '{}'::jsonb,
  recommendation text check (recommendation in ('Strong no','No','Yes','Strong yes')),
  strengths text, concerns text, submitted_at timestamptz,
  unique (interview_id, interviewer_id)
);

create table if not exists public.email_templates (
  id uuid primary key default gen_random_uuid(),
  kind text check (kind in ('interview_invite','reschedule','rejection','offer','assignment','custom')),
  name text not null, subject text not null, body text not null,
  updated_by uuid, updated_at timestamptz not null default now(),
  unique (kind, name)
);

create table if not exists public.hiring_sender (
  id int primary key default 1 check (id = 1),
  from_email public.citext, from_name text, reply_to public.citext,
  provider text not null default 'resend' check (provider in ('resend')),
  resend_domain_id text,
  domain_status text not null default 'not_set' check (domain_status in ('not_set','pending','verified','failed')),
  dns_records jsonb,
  api_key_enc bytea,
  verified_at timestamptz, last_test_at timestamptz, last_test_ok boolean, pending_since timestamptz,
  updated_by uuid references public.users_profile(id), updated_at timestamptz not null default now()
);
insert into public.hiring_sender (id) values (1) on conflict (id) do nothing;

create table if not exists public.email_sends (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid, application_id uuid references public.applications(id) on delete set null,
  template_id uuid references public.email_templates(id), from_email text not null, to_email text not null,
  subject text not null, body_rendered text not null,
  status text not null default 'Queued' check (status in ('Queued','Sent','Delivered','Bounced','Complained','Failed','Cancelled')),
  send_after timestamptz, provider_id text, error text, sent_by uuid, confirmed_at timestamptz not null,
  attachments jsonb, created_at timestamptz not null default now()
);
create index if not exists email_sends_queue_idx on public.email_sends (status, send_after);
create index if not exists email_sends_provider_idx on public.email_sends (provider_id);

create table if not exists public.offer_letters (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  version int not null default 1, template_id uuid,
  fields jsonb not null,
  pdf_path text,
  status text not null default 'Draft' check (status in ('Draft','Pending approval','Approved','Sent','Accepted','Declined','Expired','Withdrawn')),
  approved_by uuid, approved_at timestamptz, sent_at timestamptz, responded_at timestamptz,
  response_token_hash text, token_expires_at timestamptz, response_ip text,
  decline_reason text, created_by uuid, created_at timestamptz not null default now(),
  unique (application_id, version)
);

-- ---------------------------------------------------------------------
-- Access helpers (security definer, same style as is_admin())
-- ---------------------------------------------------------------------
create or replace function public.can_view_opening(p_opening uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.opening_team t where t.opening_id = p_opening and t.user_id = auth.uid())
$$;

create or replace function public.is_panel_for_opening(p_opening uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.interview_panel ip
      join public.interviews i on i.id = ip.interview_id
      join public.applications a on a.id = i.application_id
     where a.opening_id = p_opening and ip.user_id = auth.uid())
$$;

create or replace function public.can_manage_opening(p_opening uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.opening_team t
     where t.opening_id = p_opening and t.user_id = auth.uid() and t.role in ('hiring_manager', 'coordinator'))
$$;

create or replace function public.is_any_opening_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (select 1 from public.opening_team t where t.user_id = auth.uid() and t.role in ('hiring_manager', 'coordinator'))
$$;

create or replace function public.is_interviewer_for(p_candidate uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.interview_panel ip
      join public.interviews i on i.id = ip.interview_id
      join public.applications a on a.id = i.application_id
     where a.candidate_id = p_candidate and ip.user_id = auth.uid())
$$;

create or replace function public.can_manage_candidate(p_candidate uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.applications a where a.candidate_id = p_candidate and public.can_manage_opening(a.opening_id))
$$;

create or replace function public.can_view_candidate(p_candidate uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_manage_candidate(p_candidate) or public.is_interviewer_for(p_candidate)
$$;

create or replace function public.can_manage_application(p_application uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.applications a where a.id = p_application and public.can_manage_opening(a.opening_id))
$$;

create or replace function public.in_interview_panel(p_interview uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.interview_panel ip where ip.interview_id = p_interview and ip.user_id = auth.uid())
$$;

create or replace function public.can_manage_interview(p_interview uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.interviews i where i.id = p_interview and public.can_manage_application(i.application_id))
$$;

-- An interviewer's own scorecard is always visible; others' only to admin, the opening's managers, or a panel member who has submitted theirs.
create or replace function public.scorecard_visible(p_interview uuid, p_interviewer uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_interviewer = auth.uid()
      or public.can_manage_interview(p_interview)
      or exists (select 1 from public.scorecards s where s.interview_id = p_interview and s.interviewer_id = auth.uid() and s.submitted_at is not null)
$$;

create or replace function public.has_hiring_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin()
      or exists (select 1 from public.opening_team t where t.user_id = auth.uid())
      or exists (select 1 from public.interview_panel ip where ip.user_id = auth.uid())
$$;

create or replace function public.can_see_salary(p_candidate uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.can_manage_candidate(p_candidate)
$$;

-- Candidate list for people who may see them: salary is null unless can_see_salary().
create or replace view public.candidates_safe with (security_invoker = true) as
select c.id, c.full_name, c.email, c.phone, c.phone_norm, c.location, c.current_company, c.current_title,
       c.experience_years, c.notice_period_days, c.linkedin_url, c.portfolio_url, c.resume_path, c.source, c.source_detail,
       c.tags, c.consent_at, c.consent_source, c.retain_until, c.anonymised_at, c.created_at, c.updated_at,
       p.expected_ctc, p.current_ctc
  from public.candidates c
  left join public.candidate_comp p on p.candidate_id = c.id;

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------
create or replace function public.hiring_set_retain_until()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.retain_until is null then
    new.retain_until := (new.created_at + make_interval(months => (select retention_months from public.hiring_settings where id = 1)))::date;
  end if;
  return new;
end
$$;
drop trigger if exists candidates_retain on public.candidates;
create trigger candidates_retain before insert on public.candidates for each row execute function public.hiring_set_retain_until();

create or replace function public.hiring_touch_updated()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end
$$;
drop trigger if exists candidates_touch on public.candidates;
create trigger candidates_touch before update on public.candidates for each row execute function public.hiring_touch_updated();

-- The opening's hiring manager is always on its team.
create or replace function public.hiring_sync_manager()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.hiring_manager_id is not null then
    insert into public.opening_team (opening_id, user_id, role) values (new.id, new.hiring_manager_id, 'hiring_manager') on conflict do nothing;
  end if;
  return new;
end
$$;
drop trigger if exists job_openings_manager on public.job_openings;
create trigger job_openings_manager after insert or update of hiring_manager_id on public.job_openings for each row execute function public.hiring_sync_manager();

-- A stage must belong to the application's opening.
create or replace function public.hiring_check_stage()
returns trigger language plpgsql as $$
begin
  if not exists (select 1 from public.opening_stages s where s.id = new.stage_id and s.opening_id = new.opening_id) then
    raise exception 'That stage does not belong to this opening.' using errcode = 'invalid_parameter_value';
  end if;
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then new.stage_entered_at := now(); end if;
  return new;
end
$$;
drop trigger if exists applications_stage_check on public.applications;
create trigger applications_stage_check before insert or update of stage_id on public.applications for each row execute function public.hiring_check_stage();

-- Only an Admin approves an offer (service role included for the public accept route).
create or replace function public.hiring_guard_offer()
returns trigger language plpgsql as $$
begin
  if new.status = 'Approved' and (tg_op = 'INSERT' or old.status is distinct from 'Approved') then
    if not (public.is_admin() or current_user = 'service_role') then
      raise exception 'Only an Admin can approve an offer.' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists offer_letters_guard on public.offer_letters;
create trigger offer_letters_guard before insert or update of status on public.offer_letters for each row execute function public.hiring_guard_offer();

-- A submitted scorecard is locked.
create or replace function public.hiring_lock_scorecard()
returns trigger language plpgsql as $$
begin
  if old.submitted_at is not null and current_user <> 'service_role' then
    raise exception 'A submitted scorecard cannot be changed.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
drop trigger if exists scorecards_lock on public.scorecards;
create trigger scorecards_lock before update on public.scorecards for each row execute function public.hiring_lock_scorecard();

-- Audit trail into activity_log (entity_type hiring.<table>). The sender key is masked.
create or replace function public.hiring_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end;
  v_actor uuid := (select p.id from public.users_profile p where p.id = auth.uid());
  v_id text;
begin
  if tg_table_name = 'hiring_sender' then
    v_old := case when v_old is null then null else jsonb_set(v_old, '{api_key_enc}', to_jsonb(case when v_old->>'api_key_enc' is null then null else '***' end), true) end;
    v_new := case when v_new is null then null else jsonb_set(v_new, '{api_key_enc}', to_jsonb(case when v_new->>'api_key_enc' is null then null else '***' end), true) end;
  end if;
  if tg_table_name = 'email_sends' then
    v_old := v_old - 'body_rendered'; v_new := v_new - 'body_rendered';
  end if;
  v_id := coalesce(v_new->>'id', v_old->>'id', v_new->>'candidate_id', v_old->>'candidate_id', '1');
  insert into public.activity_log (actor_id, entity_type, entity_id, action, before, after)
  values (v_actor, 'hiring.' || tg_table_name, v_id, lower(tg_op), v_old, v_new);
  return coalesce(new, old);
end
$$;
do $$
declare t text;
begin
  foreach t in array array['hiring_departments','hiring_settings','job_openings','opening_stages','opening_team','candidates','candidate_comp','opening_comp',
    'applications','candidate_notes','import_batches','interviews','interview_panel','scorecards','scorecard_templates',
    'email_templates','hiring_sender','email_sends','offer_letters'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_hiring_log', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.hiring_log()', t || '_hiring_log', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- Retention: anonymise candidates past retain_until who are not hired.
-- Returns the resume paths so the job can delete the files.
-- ---------------------------------------------------------------------
create or replace function public.hiring_anonymise_due(p_today date default null)
returns setof text language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select c.id, c.resume_path from public.candidates c
     where c.anonymised_at is null and c.retain_until is not null
       and c.retain_until < coalesce(p_today, (now() at time zone 'Asia/Kolkata')::date)
       and not exists (select 1 from public.applications a where a.candidate_id = c.id and a.status = 'Hired')
  loop
    perform public.hiring_anonymise(r.id);
    if r.resume_path is not null then return next r.resume_path; end if;
  end loop;
end
$$;

create or replace function public.hiring_anonymise(p_candidate uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.candidates set full_name = 'Anonymised', email = null, phone = null, phone_norm = null, location = null,
         current_company = null, current_title = null, linkedin_url = null, portfolio_url = null, resume_path = null,
         source_detail = null, tags = '{}', consent_source = null, anonymised_at = now()
   where id = p_candidate;
  delete from public.candidate_comp where candidate_id = p_candidate;
  delete from public.candidate_notes where candidate_id = p_candidate;
  update public.email_sends set to_email = 'anonymised', body_rendered = '', subject = ''
   where application_id in (select id from public.applications where candidate_id = p_candidate);
  update public.scorecards set strengths = null, concerns = null
   where interview_id in (select i.id from public.interviews i join public.applications a on a.id = i.application_id where a.candidate_id = p_candidate);
end
$$;

-- ---------------------------------------------------------------------
-- Seed defaults (editable in Hiring settings; no company names)
-- ---------------------------------------------------------------------
insert into public.scorecard_templates (name, criteria) values
  ('General interview', '[{"key":"role_skills","label":"Role skills","description":"Depth in the skills the role needs.","weight":3},{"key":"problem_solving","label":"Problem solving","description":"How they break down and solve a problem.","weight":2},{"key":"communication","label":"Communication","description":"Clear, structured, listens well.","weight":2},{"key":"ownership","label":"Ownership","description":"Takes responsibility and follows through.","weight":2}]'::jsonb)
on conflict (name) do nothing;

insert into public.email_templates (kind, name, subject, body) values
  ('interview_invite', 'Interview invite', 'Interview for {{opening_title}} at {{company_name}}',
   E'Hi {{candidate_first_name}},\n\nWe would like to invite you to an interview for {{opening_title}}.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nA calendar invite is attached. Reply to this email if the time does not work.\n\nRegards,\n{{sender_name}}'),
  ('reschedule', 'Interview rescheduled', 'Updated time: interview for {{opening_title}}',
   E'Hi {{candidate_first_name}},\n\nYour interview for {{opening_title}} has a new time.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nThe calendar invite is updated.\n\nRegards,\n{{sender_name}}'),
  ('rejection', 'Rejection', 'Your application for {{opening_title}}',
   E'Hi {{candidate_first_name}},\n\nThank you for your interest in {{opening_title}} at {{company_name}} and for the time you gave us. We have decided not to move forward with your application.\n\nWe wish you the best.\n\nRegards,\n{{sender_name}}'),
  ('offer', 'Offer', 'Your offer for {{opening_title}}',
   E'Hi {{candidate_first_name}},\n\nWe are pleased to share your offer for {{opening_title}} at {{company_name}}. The letter is attached. Use the link below to accept or decline.\n\n{{offer_link}}\n\nRegards,\n{{sender_name}}'),
  ('assignment', 'Assignment', 'Next step for {{opening_title}}',
   E'Hi {{candidate_first_name}},\n\nThe next step for {{opening_title}} is a short assignment. Details are below.\n\n{{interview_link}}\n\nRegards,\n{{sender_name}}'),
  ('custom', 'Test email', 'Hiring email test',
   E'This is a test of the hiring sender for {{company_name}}.\n\nRegards,\n{{sender_name}}')
on conflict (kind, name) do nothing;

update public.hiring_settings set offer_template =
E'{{company_name}}\n\nOffer of employment\n\nDear {{candidate_name}},\n\nWe are pleased to offer you the position of {{job_title}} at {{company_name}}.\n\nAnnual CTC: {{ctc}}\nJoining date: {{joining_date}}\nLocation: {{location}}\nReporting to: {{reporting_to}}\nProbation: {{probation}}\n\nThis offer is valid until {{expiry_date}}. Please accept or decline using the link in the email that carried this letter.\n\nSincerely,\n{{sender_name}}'
 where id = 1 and offer_template = '';

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['hiring_departments','hiring_settings','job_openings','opening_stages','opening_team','candidates','candidate_comp','opening_comp',
    'applications','application_events','candidate_notes','import_batches','interviews','interview_panel','scorecards','scorecard_templates',
    'email_templates','hiring_sender','email_sends','offer_letters'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end
$$;

-- drop-and-create so a rerun is safe
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
            where schemaname = 'public' and policyname like 'hiring\_%' loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end
$$;

create policy hiring_dept_select on public.hiring_departments for select to authenticated using (public.has_hiring_access());
create policy hiring_dept_write on public.hiring_departments for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy hiring_settings_select on public.hiring_settings for select to authenticated using (public.has_hiring_access());
create policy hiring_settings_write on public.hiring_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy hiring_openings_select on public.job_openings for select to authenticated using (public.can_view_opening(id) or public.is_panel_for_opening(id));
create policy hiring_openings_insert on public.job_openings for insert to authenticated with check (public.is_admin());
create policy hiring_openings_update on public.job_openings for update to authenticated using (public.can_manage_opening(id)) with check (public.can_manage_opening(id));
create policy hiring_openings_delete on public.job_openings for delete to authenticated using (public.is_admin());

create policy hiring_stages_select on public.opening_stages for select to authenticated using (public.can_view_opening(opening_id) or public.is_panel_for_opening(opening_id));
create policy hiring_stages_write on public.opening_stages for all to authenticated using (public.can_manage_opening(opening_id)) with check (public.can_manage_opening(opening_id));
create policy hiring_team_select on public.opening_team for select to authenticated using (public.can_view_opening(opening_id));
create policy hiring_team_write on public.opening_team for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy hiring_candidates_select on public.candidates for select to authenticated using (public.can_view_candidate(id));
create policy hiring_candidates_insert on public.candidates for insert to authenticated with check (public.is_any_opening_manager());
create policy hiring_candidates_update on public.candidates for update to authenticated using (public.can_manage_candidate(id)) with check (public.can_manage_candidate(id));
create policy hiring_candidates_delete on public.candidates for delete to authenticated using (public.is_admin());

create policy hiring_comp_select on public.candidate_comp for select to authenticated using (public.can_see_salary(candidate_id));
create policy hiring_ocomp_select on public.opening_comp for select to authenticated
  using (public.is_admin() or exists (select 1 from public.opening_team t where t.opening_id = opening_comp.opening_id and t.user_id = auth.uid() and t.role = 'hiring_manager'));
create policy hiring_ocomp_write on public.opening_comp for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy hiring_comp_write on public.candidate_comp for all to authenticated using (public.can_manage_candidate(candidate_id)) with check (public.is_any_opening_manager());

create policy hiring_apps_select on public.applications for select to authenticated
  using (public.can_manage_opening(opening_id) or public.is_interviewer_for(candidate_id));
create policy hiring_apps_write on public.applications for all to authenticated
  using (public.can_manage_opening(opening_id)) with check (public.can_manage_opening(opening_id));

create policy hiring_events_select on public.application_events for select to authenticated using (public.can_manage_application(application_id));
create policy hiring_events_insert on public.application_events for insert to authenticated with check (public.can_manage_application(application_id));

create policy hiring_notes_select on public.candidate_notes for select to authenticated
  using (public.can_manage_candidate(candidate_id) and (visibility = 'team' or public.is_admin()));
create policy hiring_notes_write on public.candidate_notes for all to authenticated
  using (public.can_manage_candidate(candidate_id) and (visibility = 'team' or public.is_admin()))
  with check (public.can_manage_candidate(candidate_id) and (visibility = 'team' or public.is_admin()));

create policy hiring_batches_select on public.import_batches for select to authenticated using (public.is_any_opening_manager());
create policy hiring_batches_write on public.import_batches for all to authenticated using (public.is_any_opening_manager()) with check (public.is_any_opening_manager());

create policy hiring_interviews_select on public.interviews for select to authenticated
  using (public.can_manage_application(application_id) or public.in_interview_panel(id));
create policy hiring_interviews_write on public.interviews for all to authenticated
  using (public.can_manage_application(application_id)) with check (public.can_manage_application(application_id));
create policy hiring_panel_select on public.interview_panel for select to authenticated
  using (public.can_manage_interview(interview_id) or user_id = auth.uid());
create policy hiring_panel_write on public.interview_panel for all to authenticated
  using (public.can_manage_interview(interview_id)) with check (public.can_manage_interview(interview_id));

create policy hiring_scoretpl_select on public.scorecard_templates for select to authenticated using (public.has_hiring_access());
create policy hiring_scoretpl_write on public.scorecard_templates for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy hiring_scorecards_select on public.scorecards for select to authenticated using (public.scorecard_visible(interview_id, interviewer_id));
create policy hiring_scorecards_insert on public.scorecards for insert to authenticated
  with check (interviewer_id = auth.uid() and public.in_interview_panel(interview_id));
create policy hiring_scorecards_update on public.scorecards for update to authenticated
  using (interviewer_id = auth.uid() and submitted_at is null) with check (interviewer_id = auth.uid());

create policy hiring_templates_admin on public.email_templates for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy hiring_sender_admin on public.hiring_sender for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy hiring_sends_select on public.email_sends for select to authenticated
  using (public.is_admin() or (application_id is not null and public.can_manage_application(application_id)));
create policy hiring_offers_select on public.offer_letters for select to authenticated
  using (public.can_manage_application(application_id));
create policy hiring_offers_write on public.offer_letters for all to authenticated
  using (public.can_manage_application(application_id)) with check (public.can_manage_application(application_id));

grant select, insert, update, delete on public.hiring_departments, public.hiring_settings, public.job_openings, public.opening_stages,
  public.opening_team, public.candidates, public.candidate_comp, public.opening_comp, public.applications, public.application_events, public.candidate_notes,
  public.import_batches, public.interviews, public.interview_panel, public.scorecards, public.scorecard_templates, public.email_templates,
  public.email_sends, public.offer_letters to authenticated;
-- The sender key is never readable by the browser: table select is replaced by a column list without api_key_enc.
grant insert, update, delete on public.hiring_sender to authenticated;
revoke select on public.hiring_sender from authenticated;
grant select (id, from_email, from_name, reply_to, provider, resend_domain_id, domain_status, dns_records, verified_at, last_test_at,
              last_test_ok, pending_since, updated_by, updated_at) on public.hiring_sender to authenticated;
grant select on public.candidates_safe to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on public.hiring_departments, public.hiring_settings, public.job_openings, public.opening_stages, public.opening_team, public.candidates,
  public.candidate_comp, public.opening_comp, public.applications, public.application_events, public.candidate_notes, public.import_batches, public.interviews,
  public.interview_panel, public.scorecards, public.scorecard_templates, public.email_templates, public.hiring_sender, public.email_sends,
  public.offer_letters to service_role;

grant execute on function public.can_view_opening(uuid), public.is_panel_for_opening(uuid), public.can_manage_opening(uuid), public.is_any_opening_manager(),
  public.is_interviewer_for(uuid), public.can_manage_candidate(uuid), public.can_view_candidate(uuid), public.can_manage_application(uuid),
  public.in_interview_panel(uuid), public.can_manage_interview(uuid), public.scorecard_visible(uuid, uuid), public.has_hiring_access(),
  public.can_see_salary(uuid) to authenticated, service_role;
revoke execute on function public.hiring_anonymise_due(date), public.hiring_anonymise(uuid) from authenticated, anon, public;
grant execute on function public.hiring_anonymise_due(date), public.hiring_anonymise(uuid) to service_role;

-- The hiring mail job joins the job list.
alter table public.job_runs drop constraint if exists job_runs_job_key_check;
alter table public.job_runs add constraint job_runs_job_key_check
  check (job_key in ('nightly_sync', 'weekend_carry', 'health_daily', 'weekly_backup', 'monthly_archive', 'portal_refresh', 'hiring_sender_check'));

-- ---------------------------------------------------------------------
-- Storage: private buckets
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('hiring-resumes', 'hiring-resumes', false, 10485760, array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  ('hiring-offers', 'hiring-offers', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "hiring-resumes read" on storage.objects;
drop policy if exists "hiring-resumes write" on storage.objects;
drop policy if exists "hiring-offers read" on storage.objects;
drop policy if exists "hiring-offers write" on storage.objects;
-- hiring-resumes/{candidate_id}/{uuid}.pdf and hiring-offers/{application_id}/v{n}.pdf
create policy "hiring-resumes read" on storage.objects for select to authenticated
  using (bucket_id = 'hiring-resumes' and public.can_view_candidate(public.try_uuid((storage.foldername(name))[1])));
create policy "hiring-resumes write" on storage.objects for all to authenticated
  using (bucket_id = 'hiring-resumes' and public.can_manage_candidate(public.try_uuid((storage.foldername(name))[1])))
  with check (bucket_id = 'hiring-resumes' and public.is_any_opening_manager());
create policy "hiring-offers read" on storage.objects for select to authenticated
  using (bucket_id = 'hiring-offers' and public.can_manage_application(public.try_uuid((storage.foldername(name))[1])));
create policy "hiring-offers write" on storage.objects for all to authenticated
  using (bucket_id = 'hiring-offers' and public.can_manage_application(public.try_uuid((storage.foldername(name))[1])))
  with check (bucket_id = 'hiring-offers' and public.can_manage_application(public.try_uuid((storage.foldername(name))[1])));


-- ---------------------------------------------------------------------
-- Round 11: Hiring follow-ups (also supabase/migrations/008_hiring_round11.sql)
-- ---------------------------------------------------------------------
-- Round 11: Hiring follow-ups. Idempotent: safe to run twice. Same SQL is folded into supabase/schema.sql.
-- 1 Google SMTP sender, 2 HTML emails, 3 interview rounds (Assignment removed), 4 offer letter settings, 5 template system keys.

-- ---------------------------------------------------------------------
-- 1. Hiring sender: second type, Google Workspace / Gmail SMTP
-- ---------------------------------------------------------------------
alter table public.hiring_sender drop constraint if exists hiring_sender_provider_check;
alter table public.hiring_sender add constraint hiring_sender_provider_check check (provider in ('resend', 'smtp'));
alter table public.hiring_sender alter column provider set default 'smtp';
alter table public.hiring_sender add column if not exists smtp_host text not null default 'smtp.gmail.com';
alter table public.hiring_sender add column if not exists smtp_port int not null default 465;
alter table public.hiring_sender add column if not exists smtp_pass_enc bytea;
alter table public.hiring_sender add column if not exists smtp_pass_last4 text;
update public.hiring_sender set provider = 'smtp' where from_email is null and provider = 'resend';

-- ---------------------------------------------------------------------
-- 2. HTML emails
-- ---------------------------------------------------------------------
alter table public.email_sends add column if not exists body_html text;
alter table public.email_sends add column if not exists sent_at timestamptz;
update public.email_sends set sent_at = created_at where sent_at is null and status in ('Sent', 'Delivered', 'Bounced', 'Complained');
alter table public.email_sends drop constraint if exists email_sends_template_id_fkey;
alter table public.email_sends add constraint email_sends_template_id_fkey foreign key (template_id) references public.email_templates(id) on delete set null;

alter table public.email_templates add column if not exists heading text;
alter table public.email_templates add column if not exists button_label text;
alter table public.email_templates add column if not exists button_link text;
alter table public.email_templates add column if not exists system_key text;
alter table public.email_templates add column if not exists description text;
alter table public.email_templates drop constraint if exists email_templates_button_link_check;
alter table public.email_templates add constraint email_templates_button_link_check check (button_link is null or button_link in ('offer_link', 'interview_link'));
alter table public.email_templates drop constraint if exists email_templates_button_pair_check;
alter table public.email_templates add constraint email_templates_button_pair_check check ((button_label is null) = (button_link is null));
create unique index if not exists email_templates_system_key_uq on public.email_templates (system_key) where system_key is not null;

-- ---------------------------------------------------------------------
-- 3. Interview rounds: the Assignment stage kind goes away
-- ---------------------------------------------------------------------
do $$
declare r record; n int;
begin
  for r in select s.id, s.opening_id, s.name from public.opening_stages s where s.kind = 'assignment' order by s.sort_order loop
    if r.name = 'Assignment' then
      n := (select count(*) from public.opening_stages x where x.opening_id = r.opening_id and x.kind = 'interview');
      loop
        n := n + 1;
        exit when not exists (select 1 from public.opening_stages x where x.opening_id = r.opening_id and x.name = 'Interview round ' || n);
      end loop;
      update public.opening_stages set kind = 'interview', name = 'Interview round ' || n where id = r.id;
    else
      update public.opening_stages set kind = 'interview' where id = r.id;
    end if;
  end loop;
end
$$;
alter table public.opening_stages drop constraint if exists opening_stages_kind_check;
alter table public.opening_stages add constraint opening_stages_kind_check check (kind in ('applied','screen','interview','offer','hired','rejected'));

update public.hiring_settings set stage_template = '[{"name":"Applied","kind":"applied"},{"name":"Screen","kind":"screen"},{"name":"Interview round 1","kind":"interview"},{"name":"Interview round 2","kind":"interview"},{"name":"Offer","kind":"offer"},{"name":"Hired","kind":"hired"},{"name":"Rejected","kind":"rejected"}]'::jsonb
 where id = 1 and stage_template = '[{"name":"Applied","kind":"applied"},{"name":"Screen","kind":"screen"},{"name":"Interview","kind":"interview"},{"name":"Assignment","kind":"assignment"},{"name":"Offer","kind":"offer"},{"name":"Hired","kind":"hired"},{"name":"Rejected","kind":"rejected"}]'::jsonb;
update public.hiring_settings set stage_template = (
  select jsonb_agg(case when e->>'kind' = 'assignment'
    then jsonb_build_object('name', case when e->>'name' = 'Assignment' then 'Interview round 2' else e->>'name' end, 'kind', 'interview') else e end order by o)
    from jsonb_array_elements(stage_template) with ordinality as t(e, o))
 where id = 1 and stage_template @> '[{"kind":"assignment"}]'::jsonb;
alter table public.hiring_settings alter column stage_template set default '[{"name":"Applied","kind":"applied"},{"name":"Screen","kind":"screen"},{"name":"Interview round 1","kind":"interview"},{"name":"Interview round 2","kind":"interview"},{"name":"Offer","kind":"offer"},{"name":"Hired","kind":"hired"},{"name":"Rejected","kind":"rejected"}]'::jsonb;

update public.interviews i set stage_id = a.stage_id from public.applications a where i.application_id = a.id and i.stage_id is null;
do $$
begin
  if not exists (select 1 from public.interviews where stage_id is null) then
    alter table public.interviews alter column stage_id set not null;
  end if;
end
$$;

-- Email template cleanup: the seeded Assignment and Test email go (when untouched and unused), else become custom.
do $$
declare s record;
begin
  for s in select * from jsonb_to_recordset($legacy$[{"kind":"interview_invite","name":"Interview invite","subject":"Interview for {{opening_title}} at {{company_name}}","body":"Hi {{candidate_first_name}},\n\nWe would like to invite you to an interview for {{opening_title}}.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nA calendar invite is attached. Reply to this email if the time does not work.\n\nRegards,\n{{sender_name}}"},{"kind":"reschedule","name":"Interview rescheduled","subject":"Updated time: interview for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nYour interview for {{opening_title}} has a new time.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nThe calendar invite is updated.\n\nRegards,\n{{sender_name}}"},{"kind":"rejection","name":"Rejection","subject":"Your application for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nThank you for your interest in {{opening_title}} at {{company_name}} and for the time you gave us. We have decided not to move forward with your application.\n\nWe wish you the best.\n\nRegards,\n{{sender_name}}"},{"kind":"offer","name":"Offer","subject":"Your offer for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nWe are pleased to share your offer for {{opening_title}} at {{company_name}}. The letter is attached. Use the link below to accept or decline.\n\n{{offer_link}}\n\nRegards,\n{{sender_name}}"},{"kind":"assignment","name":"Assignment","subject":"Next step for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nThe next step for {{opening_title}} is a short assignment. Details are below.\n\n{{interview_link}}\n\nRegards,\n{{sender_name}}"},{"kind":"custom","name":"Test email","subject":"Hiring email test","body":"This is a test of the hiring sender for {{company_name}}.\n\nRegards,\n{{sender_name}}"}]$legacy$::jsonb) as x(kind text, name text, subject text, body text) where x.kind in ('assignment', 'custom') loop
    delete from public.email_templates t
     where t.kind = s.kind and t.name = s.name and t.subject = s.subject and t.body = s.body
       and not exists (select 1 from public.email_sends e where e.template_id = t.id);
  end loop;
  -- an edited or used Assignment stays, as a custom template
  if exists (select 1 from public.email_templates where kind = 'assignment') then
    if exists (select 1 from public.email_templates where kind = 'custom' and name = 'Assignment') then
      update public.email_templates set name = 'Assignment (old)' where kind = 'assignment' and name = 'Assignment';
    end if;
    update public.email_templates set kind = 'custom' where kind = 'assignment';
  end if;
end
$$;
alter table public.email_templates drop constraint if exists email_templates_kind_check;
alter table public.email_templates add constraint email_templates_kind_check check (kind in ('interview_invite','reschedule','rejection','offer','custom'));

-- ---------------------------------------------------------------------
-- 5. Built-in templates: system keys, descriptions, new wording for untouched rows, missing rows inserted
-- ---------------------------------------------------------------------
do $$
declare d record; l record; v_id uuid;
begin
  for d in select * from jsonb_to_recordset($defaults$[{"key":"interview_invite","kind":"interview_invite","name":"Interview invite","description":"Sent when you schedule an interview. Includes a calendar invite.","subject":"Interview for {{opening_title}} at {{company_name}}","heading":"Your interview","body":"Hi {{candidate_first_name}},\n\nWe would like to invite you to {{interview_round}} for {{opening_title}}.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nA calendar invite is attached. Reply to this email if the time does not work.\n\nRegards,\n{{sender_name}}","button_label":null,"button_link":null},{"key":"reschedule","kind":"reschedule","name":"Interview rescheduled","description":"Sent when you change an interview time. Includes an updated calendar invite.","subject":"Updated time: interview for {{opening_title}}","heading":"New interview time","body":"Hi {{candidate_first_name}},\n\nYour {{interview_round}} for {{opening_title}} has a new time.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nThe calendar invite is updated. Reply to this email if the new time does not work.\n\nRegards,\n{{sender_name}}","button_label":null,"button_link":null},{"key":"rejection","kind":"rejection","name":"Rejection","description":"Sent when you reject a candidate and choose to email them.","subject":"Your application for {{opening_title}}","heading":"Your application","body":"Hi {{candidate_first_name}},\n\nThank you for your interest in {{opening_title}} at {{company_name}} and for the time you gave us. We have decided not to move forward with your application.\n\nWe wish you the best.\n\nRegards,\n{{sender_name}}","button_label":null,"button_link":null},{"key":"offer","kind":"offer","name":"Offer","description":"Sent when an approved offer goes out. Includes the offer letter as a PDF.","subject":"Your offer for {{opening_title}} at {{company_name}}","heading":"Your offer from {{company_name}}","body":"Hi {{candidate_first_name}},\n\nWe are pleased to share your offer for {{opening_title}} at {{company_name}}. Your offer letter is attached as a PDF. Use the button below to view the offer and accept or decline. You can also use this link:\n\n{{offer_link}}\n\nRegards,\n{{sender_name}}","button_label":"View and accept offer","button_link":"offer_link"},{"key":"offer_reminder","kind":"offer","name":"Offer reminder","description":"Sent when you remind a candidate about an open offer. Includes the letter again.","subject":"Reminder: your offer for {{opening_title}}","heading":"A reminder about your offer","body":"Hi {{candidate_first_name}},\n\nThis is a reminder about your offer for {{opening_title}} at {{company_name}}. The earlier link no longer works, so please use the button below or this new link:\n\n{{offer_link}}\n\nYour offer letter is attached again as a PDF.\n\nRegards,\n{{sender_name}}","button_label":"View and accept offer","button_link":"offer_link"}]$defaults$::jsonb)
           as x(key text, kind text, name text, description text, subject text, heading text, body text, button_label text, button_link text) loop
    -- give an existing row the key: the one with the default name, else the first of that kind that is not Offer reminder
    if not exists (select 1 from public.email_templates where system_key = d.key) then
      select t.id into v_id from public.email_templates t
       where t.kind = d.kind and t.system_key is null and (d.key <> 'offer' or t.name <> 'Offer reminder')
         and (t.name = d.name or d.key <> 'offer_reminder')
       order by (t.name = d.name) desc, t.updated_at limit 1;
      if v_id is not null then update public.email_templates set system_key = d.key where id = v_id; end if;
    end if;
    -- an untouched Round 10 seed gets the new wording
    select * into l from jsonb_to_recordset($legacy2$[{"kind":"interview_invite","name":"Interview invite","subject":"Interview for {{opening_title}} at {{company_name}}","body":"Hi {{candidate_first_name}},\n\nWe would like to invite you to an interview for {{opening_title}}.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nA calendar invite is attached. Reply to this email if the time does not work.\n\nRegards,\n{{sender_name}}"},{"kind":"reschedule","name":"Interview rescheduled","subject":"Updated time: interview for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nYour interview for {{opening_title}} has a new time.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nThe calendar invite is updated.\n\nRegards,\n{{sender_name}}"},{"kind":"rejection","name":"Rejection","subject":"Your application for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nThank you for your interest in {{opening_title}} at {{company_name}} and for the time you gave us. We have decided not to move forward with your application.\n\nWe wish you the best.\n\nRegards,\n{{sender_name}}"},{"kind":"offer","name":"Offer","subject":"Your offer for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nWe are pleased to share your offer for {{opening_title}} at {{company_name}}. The letter is attached. Use the link below to accept or decline.\n\n{{offer_link}}\n\nRegards,\n{{sender_name}}"},{"kind":"assignment","name":"Assignment","subject":"Next step for {{opening_title}}","body":"Hi {{candidate_first_name}},\n\nThe next step for {{opening_title}} is a short assignment. Details are below.\n\n{{interview_link}}\n\nRegards,\n{{sender_name}}"},{"kind":"custom","name":"Test email","subject":"Hiring email test","body":"This is a test of the hiring sender for {{company_name}}.\n\nRegards,\n{{sender_name}}"}]$legacy2$::jsonb) as y(kind text, name text, subject text, body text) where y.kind = d.kind and y.name = d.name;
    if found then
      update public.email_templates set subject = d.subject, body = d.body, heading = d.heading, button_label = d.button_label, button_link = d.button_link,
             description = d.description, updated_at = now()
       where system_key = d.key and subject = l.subject and body = l.body and heading is null;
    end if;
    -- always fill what the editor needs where it is still empty
    update public.email_templates set description = d.description where system_key = d.key and description is null;
    update public.email_templates set heading = d.heading where system_key = d.key and heading is null and subject = d.subject and body = d.body;
    insert into public.email_templates (kind, name, subject, heading, body, button_label, button_link, system_key, description)
      values (d.kind, d.name, d.subject, d.heading, d.body, d.button_label, d.button_link, d.key, d.description)
      on conflict do nothing;
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 4. Offer letter settings (Admin only)
-- ---------------------------------------------------------------------
create table if not exists public.offer_letter_settings (
  id int primary key default 1 check (id = 1),
  company_email text, company_phone text, company_address text, company_website text,
  logo_path text, signature_path text, images_updated_at timestamptz,
  signatory_name text, signatory_title text,
  default_comp_label text not null default 'Stipend' check (default_comp_label in ('Stipend', 'Salary')),
  default_working_days_hours text,
  default_probation_months int not null default 2,
  default_notice_days int not null default 15,
  default_acceptance_days int not null default 2,
  wording jsonb not null default '{}'::jsonb,
  updated_by uuid references public.users_profile(id),
  updated_at timestamptz not null default now()
);
insert into public.offer_letter_settings (id) values (1) on conflict (id) do nothing;
alter table public.offer_letter_settings enable row level security;
drop policy if exists hiring_offer_settings_admin on public.offer_letter_settings;
create policy hiring_offer_settings_admin on public.offer_letter_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.offer_letter_settings to authenticated;
grant all on public.offer_letter_settings to service_role;

-- Logo and signature live in the private hiring-offers bucket under branding/ (no policy matches that folder, so only the server reads it).
update storage.buckets set allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg'] where id = 'hiring-offers';

-- ---------------------------------------------------------------------
-- Browser roles: new sender columns readable, the SMTP password never
-- ---------------------------------------------------------------------
revoke select on public.hiring_sender from authenticated;
grant select (id, from_email, from_name, reply_to, provider, resend_domain_id, domain_status, dns_records, verified_at, last_test_at,
              last_test_ok, pending_since, updated_by, updated_at, smtp_host, smtp_port, smtp_pass_last4) on public.hiring_sender to authenticated;

-- Audit trail: mask both secrets, keep rendered email bodies out of the log.
create or replace function public.hiring_log()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end;
  v_actor uuid := (select p.id from public.users_profile p where p.id = auth.uid());
  v_id text;
  k text;
begin
  if tg_table_name = 'hiring_sender' then
    foreach k in array array['api_key_enc', 'smtp_pass_enc'] loop
      v_old := case when v_old is null then null else jsonb_set(v_old, array[k], to_jsonb(case when v_old->>k is null then null else '***' end), true) end;
      v_new := case when v_new is null then null else jsonb_set(v_new, array[k], to_jsonb(case when v_new->>k is null then null else '***' end), true) end;
    end loop;
  end if;
  if tg_table_name = 'email_sends' then
    v_old := v_old - 'body_rendered' - 'body_html'; v_new := v_new - 'body_rendered' - 'body_html';
  end if;
  v_id := coalesce(v_new->>'id', v_old->>'id', v_new->>'candidate_id', v_old->>'candidate_id', '1');
  insert into public.activity_log (actor_id, entity_type, entity_id, action, before, after)
  values (v_actor, 'hiring.' || tg_table_name, v_id, lower(tg_op), v_old, v_new);
  return coalesce(new, old);
end
$$;
drop trigger if exists offer_letter_settings_hiring_log on public.offer_letter_settings;
create trigger offer_letter_settings_hiring_log after insert or update or delete on public.offer_letter_settings for each row execute function public.hiring_log();

-- Round 12: Slack notifications toggle
-- Round 12: Slack notifications on/off toggle. Safe to run twice.
-- app_settings stays service role only; no new grants or policies.
alter table public.app_settings add column if not exists slack_enabled boolean not null default true;
alter table public.app_settings add column if not exists slack_due_reminder_enabled boolean not null default true;
alter table public.app_settings add column if not exists slack_carry_over_enabled boolean not null default true;
alter table public.app_settings add column if not exists slack_health_enabled boolean not null default true;
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
