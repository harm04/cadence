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
