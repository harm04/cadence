-- =====================================================================
-- Cadence QA round 6, item 4. Run once in the Supabase SQL editor after 002.
-- Safe to run again. Replaces portal_client_id() and clears any staff auth id
-- that an earlier sign-in attempt may have stored on a portal row.
-- =====================================================================

-- A staff session is never a portal user, whatever client_portal_users holds.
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

update public.client_portal_users u
   set auth_user_id = null
 where auth_user_id is not null
   and exists (select 1 from public.users_profile p where p.id = u.auth_user_id);
