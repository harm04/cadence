-- LOCAL TESTING ONLY. Creates the 8 team members with fixed ids so the
-- seed and the RLS smoke test can run without Supabase Auth. In production
-- use npm run db:users instead.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'admin@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'member1@example.test'),
  ('00000000-0000-0000-0000-000000000003', 'member2@example.test'),
  ('00000000-0000-0000-0000-000000000004', 'member3@example.test'),
  ('00000000-0000-0000-0000-000000000005', 'member4@example.test'),
  ('00000000-0000-0000-0000-000000000006', 'member5@example.test'),
  ('00000000-0000-0000-0000-000000000007', 'member6@example.test'),
  ('00000000-0000-0000-0000-000000000008', 'member7@example.test'),
  ('00000000-0000-0000-0000-0000000000c1', 'owner@client.example.test')
on conflict do nothing;

insert into public.users_profile (id, name, short_name, role, function, work_email, is_lead, can_edit_weekly_links, sort_order) values
  ('00000000-0000-0000-0000-000000000001', 'Admin User', 'Admin', 'admin', 'PM', 'admin@example.test', false, true, 1),
  ('00000000-0000-0000-0000-000000000002', 'Team Member 1', 'Member 1', 'member', 'GBP', 'member1@example.test', true, true, 2),
  ('00000000-0000-0000-0000-000000000003', 'Team Member 2', 'Member 2', 'member', 'Website', 'member2@example.test', true, false, 3),
  ('00000000-0000-0000-0000-000000000004', 'Team Member 3', 'Member 3', 'member', 'Website', 'member3@example.test', false, false, 4),
  ('00000000-0000-0000-0000-000000000005', 'Team Member 4', 'Member 4', 'member', 'Off-page', 'member4@example.test', false, false, 5),
  ('00000000-0000-0000-0000-000000000006', 'Team Member 5', 'Member 5', 'member', 'Off-page', 'member5@example.test', false, false, 6),
  ('00000000-0000-0000-0000-000000000007', 'Team Member 6', 'Member 6', 'member', 'Review reply', 'member6@example.test', false, false, 7),
  ('00000000-0000-0000-0000-000000000008', 'Team Member 7', 'Member 7', 'member', 'Fact Check', 'member7@example.test', false, false, 8)
on conflict do nothing;
