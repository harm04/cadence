-- =====================================================================
-- Cadence by Pixelizt: the 6 scheduled jobs (spec section 8).
-- pg_cron calls the app's job route (/api/cron/[job]), which does the work
-- with the service role. Run this file only after the app is deployed.
-- Each job can also be run by hand: Ops & playbook > Run now (Admin), or
--   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://APP/api/cron/JOB?force=1
--
-- Before running, store two secrets in Supabase Vault: README section 7,
-- step 3 has a block that creates or updates them. This file is idempotent:
-- run it again at any time.
-- Each job POSTs to {APP_URL}/api/cron/{job} with the CRON_SECRET bearer token.
-- The route applies the IST date guards and writes job_runs.
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Stop early, with instructions, when the Vault secrets are missing (README section 7, step 3).
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cadence_app_url')
     or not exists (select 1 from vault.secrets where name = 'cadence_cron_secret') then
    raise exception 'Add the Vault secrets cadence_app_url and cadence_cron_secret first (README, Scheduled jobs, step 3), then run this file again.';
  end if;
end
$$;

create or replace function public.call_cron_job(p_job text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cadence_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cadence_cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'Vault secrets cadence_app_url and cadence_cron_secret are required.';
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/api/cron/' || p_job,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := jsonb_build_object('job', p_job),
    timeout_milliseconds := 60000
  );
end
$$;
revoke execute on function public.call_cron_job(text) from public, anon, authenticated;

-- Re-running this file replaces the schedules and removes retired cadence_* ones.
do $$
declare
  j record;
  v_names text[] := array['cadence_nightly_sync', 'cadence_weekend_carry', 'cadence_health_daily',
                          'cadence_weekly_backup', 'cadence_monthly_archive', 'cadence_portal_refresh', 'cadence_hiring_sender_check'];
begin
  for j in select jobname from cron.job where jobname like 'cadence\_%' and not (jobname = any (v_names)) loop
    perform cron.unschedule(j.jobname);
  end loop;
  for j in
    select * from (values
      ('cadence_nightly_sync',    '30 12 * * *',    'nightly_sync'),     -- 18:00 IST daily
      ('cadence_weekend_carry',   '30 14 * * *',    'weekend_carry'),    -- 20:00 IST, route runs only on 7, 14, 21 and month end
      ('cadence_health_daily',    '30 13 * * *',    'health_daily'),     -- 19:00 IST daily
      ('cadence_weekly_backup',   '30 21 * * 6',    'weekly_backup'),    -- Sunday 03:00 IST
      ('cadence_monthly_archive', '30 22 28-31 * *', 'monthly_archive'), -- 04:00 IST; fires on the 29th to the 1st, route runs only when IST day is the 1st
      ('cadence_portal_refresh',  '*/5 * * * *',    'portal_refresh'),   -- every 5 minutes
      ('cadence_hiring_sender_check', '*/30 * * * *', 'hiring_sender_check') -- every 30 minutes
    ) as t (name, schedule, job)
  loop
    if exists (select 1 from cron.job where jobname = j.name) then
      perform cron.unschedule(j.name);
    end if;
    perform cron.schedule(j.name, j.schedule, format('select public.call_cron_job(%L)', j.job));
  end loop;
end
$$;
