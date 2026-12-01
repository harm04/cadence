-- =====================================================================
-- Cadence QA round 8b. Run once in the Supabase SQL editor after 004.
-- Safe to run again. Adds the Services list to each client.
-- RLS is unchanged: staff read, Admin write, like every other client column.
-- The activity log trigger on clients already records the change.
-- =====================================================================

alter table public.clients add column if not exists services text[] not null default '{}';

alter table public.clients drop constraint if exists clients_services_allowed;
alter table public.clients add constraint clients_services_allowed check (
  services <@ array[
    'Website', 'Website SEO', 'Google SEO', 'Meta Ads', 'Google Ads',
    'Review Consultation', 'Walk-in consultation', 'Influencer guidance consultation'
  ]::text[]
);
