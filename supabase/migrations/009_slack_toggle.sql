-- Round 12: Slack notifications on/off toggle. Safe to run twice.
-- app_settings stays service role only; no new grants or policies.
alter table public.app_settings add column if not exists slack_enabled boolean not null default true;
alter table public.app_settings add column if not exists slack_due_reminder_enabled boolean not null default true;
alter table public.app_settings add column if not exists slack_carry_over_enabled boolean not null default true;
alter table public.app_settings add column if not exists slack_health_enabled boolean not null default true;
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
