-- =====================================================================
-- Cadence QA round 8. Run once in the Supabase SQL editor after 003.
-- Safe to run again. Every active team member is in #general.
-- =====================================================================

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
