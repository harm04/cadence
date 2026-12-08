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
