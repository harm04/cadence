# Cadence · by Pixelizt

Cadence replaces the Google Sheet "Project Management v1.01". It holds the Tracker (29 clients x 309 tasks), weekly tables, weekly links, team chat, client reports and the client portal.

- Source of truth: `CADENCE_PRODUCTION_SPEC.md` (v4, approved by the product owner).
- Look and behaviour: `pixelizt_v101_screens_v4.html` (approved prototype).
- Stack: Next.js 15 (App Router, TypeScript strict), Tailwind CSS, Supabase (Postgres, Auth, Realtime, Storage, pg_cron), Resend, Groq + Gemini, Vercel.

The Google Sheet "Project Management v1.01" is never written to by anything in this repo.

## Build status

All 10 phases of the spec are built.

| Phase | What                                                                                                  |
| ----- | ----------------------------------------------------------------------------------------------------- |
| 1     | Schema, RLS, seed, auth, app shell, UI primitives                                                     |
| 2     | Tracker and task drawer (virtualized grid, filters, approvals, proof links with HTTP check, Realtime) |
| 3     | Weekly tables (one per member, own tasks, lead and Admin approval, Due list)                          |
| 4     | Weekly links (the GBP lead's weekly plan)                                                             |
| 5     | Client 360, client reports, AI weekly messages                                                        |
| 6     | Client portal with the 29-client staff preview and email code sign-in                                 |
| 7     | Team chat: channels, groups, direct messages, sharing Cadence items, files and images, sound          |
| 8     | Pilot AI with server-side permission checks                                                           |
| 9     | Today, Rules & blockers, Ops & playbook, the 6 IST scheduled jobs                                     |
| 10    | Hardening, full checks, this README                                                                   |

## What you need

- Node.js 22 (see `.nvmrc`) and npm 10
- A Supabase account (free tier is enough)
- A Vercel account (Hobby is enough)

## 1. Create the Supabase project

1. Go to https://supabase.com/dashboard and click **New project**.
2. Region: **South Asia (Mumbai)** is closest to the team. Save the database password somewhere safe.
3. When the project is ready, open **Project Settings > API** and copy:
   - Project URL
   - `anon` public key
   - `service_role` secret key (server only, never share it)

## 2. Create the database

Open **SQL Editor > New query** in Supabase and run these files from this repo, in this order. Paste each file's full contents and click **Run**.

1. `supabase/schema.sql` (enums, tables, indexes, helper functions, business-rule triggers)
2. `supabase/policies.sql` (Row Level Security, storage buckets and their policies, realtime publication)

Both should finish with "Success. No rows returned".

## 3. Set environment variables

```bash
cp .env.example .env.local
```

Fill in `.env.local`:

| Variable                              | Where it comes from                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`            | Supabase Project URL                                                                                                                 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`       | Supabase `anon` key                                                                                                                  |
| `SUPABASE_SERVICE_ROLE_KEY`           | Supabase `service_role` key (server only)                                                                                            |
| `PASSWORD_DISPLAY_KEY`                | Any random string of 32+ characters. Encrypts the copy of staff passwords the Admin can reveal in Manage. Never change it after go-live. |
| `SETTINGS_ENCRYPTION_KEY`             | Another random string of 32+ characters (encrypts AI and Slack keys)                                                                 |
| `CRON_SECRET`                         | Another random string of 32+ characters                                                                                              |
| `APP_URL`                             | `http://localhost:3000` locally, your Vercel URL in production                                                                       |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Resend dashboard (job emails; the portal code goes through Supabase SMTP, see step 6)                                                |
| `GROQ_API_KEY`, `GEMINI_API_KEY`      | Groq and Google AI Studio (Pilot and weekly messages; can also be set in Manage)                                                     |
| `SLACK_WEBHOOK_URL`                   | Slack incoming webhook (job summaries; can also be set in Manage)                                                                    |

Make a random string with: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

## 4. Install and create the team accounts

```bash
npm install
npm run db:users
```

`db:users` creates the 8 team accounts from the seed (Admin User is the only Admin; Member 1 and Member 2 are leads). It asks for each work email and password in the terminal. Press Enter on a password to generate a 12 character one; generated passwords are printed once at the end. You can also set them in `.env.local` as `CADENCE_EMAIL_ADMIN`, `CADENCE_PASSWORD_ADMIN`, `CADENCE_EMAIL_MEMBER_1` and so on. Emails and passwords are never stored in the repo.

## 5. Load the seed data

In the Supabase SQL editor, run `supabase/seed.sql`.

It adds 29 clients, 309 tasks in 13 phases, task owners, client assignments, 6 rules, the playbook, 3 checklists, 5 sample weekly-link rows and 3 chat channels. Creating each client also creates its 309 Tracker cells, so you get 8,961 Tracker entries, all "not marked". It refuses to run until step 4 is done, and it is safe to run again.

`seed.sql` is generated. To change seed data, edit `supabase/seed-data/cadence_seed_sanitized.json` and run:

```bash
npm run db:seed
```

## 6. Client portal sign-in (email code)

Clients sign in at `/p` with a 6 digit code sent to their portal email (Manage > Clients > portal email). The code is sent by Supabase Auth, through Resend.

1. Resend: add and verify your sending domain, then create an API key.
2. Supabase **Authentication > Emails > SMTP Settings**: turn on custom SMTP. Host `smtp.resend.com`, port `465`, user `resend`, password = the Resend API key, sender = `RESEND_FROM_EMAIL`.
3. Supabase **Authentication > Providers > Email**: Email OTP expiration `600` seconds, OTP length `6`. "Allow new users to sign up" can be off: the app creates each portal user itself with the service role, only for a saved portal email.
4. Supabase **Authentication > Emails > Templates > Magic Link**: subject `Your Pixelizt portal code`, body = the contents of `supabase/templates/portal-code.html` (it shows `{{ .Token }}`).

Limits enforced by the app: 3 codes per email and 10 per IP address in 15 minutes, 5 wrong tries per code, portal sessions end after 30 days. Staff accounts can never sign in through the portal.

## 7. Scheduled jobs (after deploying)

The 6 jobs (spec 8) run from Supabase pg_cron, which calls `POST {APP_URL}/api/cron/{job}` with `Authorization: Bearer {CRON_SECRET}`. The route applies the IST date guards and writes one `job_runs` row per run. The Ops & playbook page shows the last run, result and next run of each, and an Admin can press **Run now**.

| Job               | When (IST)                                  | What                                                                         |
| ----------------- | ------------------------------------------- | ---------------------------------------------------------------------------- |
| `nightly_sync`    | Daily 6:00 PM                               | Counts weekly-table tasks due tomorrow, posts to Slack                       |
| `health_daily`    | Daily 7:00 PM                               | Checks every proof link, stores the HTTP code, Slack and Admin email summary |
| `weekend_carry`   | 8:00 PM on the 7th, 14th, 21st and last day | Carries unapproved tasks into the next week                                  |
| `weekly_backup`   | Sunday 3:00 AM                              | Every table as JSON in Storage `backups/{date}/`                             |
| `monthly_archive` | 1st of the month 4:00 AM                    | Last month's weekly tables and messages to `backups/archive/YYYY-MM/`        |
| `portal_refresh`  | Every 5 minutes                             | Checks every client portal loads                                             |

### Exact setup steps (safe to repeat)

1. Deploy the app and set `CRON_SECRET` (a long random string) in Vercel > Settings > Environment Variables. Redeploy.
2. Supabase > **Database > Extensions**: turn on `pg_cron` and `pg_net` (cron.sql also creates them if your role may).
3. Supabase > **SQL editor**, store the two Vault secrets. This block creates them the first time and updates them on later runs; replace both values first:

   ```sql
   do $$
   declare v_url text := 'https://your-app.vercel.app'; v_secret text := 'paste the CRON_SECRET value';
   begin
     if exists (select 1 from vault.secrets where name = 'cadence_app_url') then
       perform vault.update_secret((select id from vault.secrets where name = 'cadence_app_url'), v_url);
     else
       perform vault.create_secret(v_url, 'cadence_app_url');
     end if;
     if exists (select 1 from vault.secrets where name = 'cadence_cron_secret') then
       perform vault.update_secret((select id from vault.secrets where name = 'cadence_cron_secret'), v_secret);
     else
       perform vault.create_secret(v_secret, 'cadence_cron_secret');
     end if;
   end $$;
   ```

4. Paste the whole of `supabase/cron.sql` into the SQL editor and run it. It is idempotent: running it again replaces the 6 schedules (and removes any old `cadence_*` schedule that is no longer in the list) without creating duplicates. It stops with a clear message if a Vault secret is missing.
5. Check: `select jobname, schedule, active from cron.job where jobname like 'cadence_%';` shows 6 rows. After 5 minutes `select * from cron.job_run_details order by start_time desc limit 5;` shows `portal_refresh` succeeding, and Ops & playbook shows its last run.

To run one job by hand:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/health_daily"
```

Add `?force=1` to run `weekend_carry` or `monthly_archive` on a day the guard would skip.

Slack and email are optional: without a Slack webhook or Resend key a job still runs and records "skipped" for that channel.

## 8. Pilot (AI)

Pilot uses Groq (`llama-3.3-70b-versatile`) first and Gemini (`gemini-2.0-flash`) as fallback. An Admin can paste the keys in Manage > Team, under the integration cards (stored encrypted with `SETTINGS_ENCRYPTION_KEY`), or set `GROQ_API_KEY` and `GEMINI_API_KEY`. Without any key Pilot still answers the built-in questions with its rule-based reader.

Every change Pilot makes goes through the same Server Actions as the screens, after `can()` checks the signed-in person. If they are not allowed, Pilot answers with the exact refusal and changes nothing. Pilot is limited to 20 messages per person in 10 minutes and every request is written to `activity_log`.

## 9. Run locally

```bash
npm run dev
```

Open http://localhost:3000 and sign in with a team account. Admins land on Today, members on the Tracker.

The design check page is at http://localhost:3000/dev/ui (add `?role=member` to see the Team Member view). It shows every UI primitive in every state inside the real app shell, for comparing with the prototype. It is not served in production unless `ENABLE_DEV_UI=true`, and even then only to signed-in staff.

## 10. Deploy to Vercel

1. Push this folder to a GitHub repository.
2. In Vercel: **Add New > Project**, import the repository. Framework preset: Next.js. No build settings to change.
3. Add every variable from `.env.local` under **Settings > Environment Variables** (Production and Preview). Set `APP_URL` to the Vercel URL.
4. Deploy.
5. In Supabase, open **Authentication > URL Configuration** and set **Site URL** to the Vercel URL.

## Commands

| Command             | What it does                                                            |
| ------------------- | ----------------------------------------------------------------------- |
| `npm run dev`       | Local dev server                                                        |
| `npm run build`     | Production build                                                        |
| `npm run start`     | Serve the production build                                              |
| `npm run lint`      | ESLint, including a rule that rejects the em dash character             |
| `npm run typecheck` | TypeScript strict check                                                 |
| `npm run test`      | Vitest unit tests (permissions, seed, dates, status, banned characters) |
| `npm run test:rls`  | RLS and business-rule smoke test on a throwaway local Postgres          |
| `npm run test:e2e`  | Playwright end-to-end tests against a running local build (see below)   |
| `npm run db:seed`   | Regenerate `supabase/seed.sql` from the seed JSON                       |
| `npm run db:users`  | Create or update the team accounts in Supabase Auth                     |

### Testing the SQL locally (optional)

With any local Postgres 15+ you can check the schema, policies and seed without Supabase:

```bash
createdb cadence_test
psql -d cadence_test -v ON_ERROR_STOP=1 \
  -f supabase/tests/local-supabase-stub.sql -f supabase/schema.sql -f supabase/policies.sql \
  -f supabase/tests/local-users.sql -f supabase/seed.sql
psql -d cadence_test -f supabase/tests/rls-smoke.sql
```

`rls-smoke.sql` checks over 100 rules as Admin, lead, member, a non-member of a channel and a client portal user, then rolls everything back. The files in `supabase/tests/` are for local testing only; never run them on Supabase.

### End-to-end tests (local only)

The Playwright tests in `e2e/` sign in as the seeded Admin, a Lead (Member 1) and a member (Member 5) using the `CADENCE_EMAIL_*` and `CADENCE_PASSWORD_*` values in `.env.local`, and they read and write the database at `E2E_DATABASE_URL` (default: the local Supabase database on port 54322). They create and remove their own test rows. Never point them at production.

```bash
supabase start                 # local Supabase
npm run build && npm run start # in one terminal
npm run test:e2e               # in another
```

## Updating an existing database

Projects created before QA round 1: run `supabase/migrations/001_qa_round1.sql` once in the SQL editor. It is safe to run again.

If you already ran an earlier version of `schema.sql` and `policies.sql` on a project that holds no real data yet, the simplest path is a fresh project, or drop the `public` schema objects and run steps 2, 4 and 5 again. Both files are written to run once on an empty project; re-running `schema.sql` on a live database is not supported. `seed.sql` is safe to run again.

## Tracker notes

- The grid loads in one call (`tracker_grid()`), with one status, proof and Client-visible character per task for each client. Dates are worked out from the onboarding date plus the task offsets.
- Status changes arrive live for everyone through Supabase Realtime. Proof link changes reload the grid.
- Client-visible is stored per cell (`tracker_entries.client_visible`), starting from the task's default. Switching it for one client never changes the other clients.
- Proof links are checked over HTTP when added. Links to private or local addresses are refused, and only the server can record the HTTP result.
- Deep links: `/tracker?client=PXL-024&task=TASK-046` opens that cell's drawer; `/tracker?task=TASK-046` scrolls to the task.

## How permissions work

Every permission is enforced twice:

1. **Postgres RLS** (`supabase/policies.sql`) using the helpers `is_admin()`, `is_lead()`, `my_profile_id()`, `is_assigned()`, `owns_task()`, `is_chat_member()` and `portal_client_id()`.
2. **Server code** through one shared function, `can(user, action, resource)` in `lib/auth/permissions.ts`. The UI uses it to disable controls, every Server Action calls `assertCan` before writing, and Pilot calls the same function before any change.

Business rules live in the database (`supabase/schema.sql`): new clients and tasks create their Tracker cells, date windows follow onboarding dates and task offsets, Admin approval needs lead approval first (except tasks owned only by Admins) and marks the cell Done, the last Admin cannot be removed, and every change writes `activity_log`.

Secrets stay on the server. The browser only ever sees the Supabase URL and anon key. `app_settings` has no API access at all, and the encrypted password column is not readable through the API.

## Project layout

```
app/
  (auth)/sign-in/          staff sign-in (email + password)
  (app)/layout.tsx         top bar, sidebar, Pilot drawer (staff only)
  (app)/today|tracker|weekly|weekly-links|chat|clients|reports|portal-preview|rules|ops|manage
  p/                       client portal (Route Handlers: page, sign-in, code, verify, report)
  api/pilot, api/cron/[job]
  dev/ui                   design check page
components/ui/             Button, IconButton, Tooltip, StatusChip, StatusSelect, Toggle, Modal, Drawer,
                           Segmented, Tabs, Table, Toast, Avatar, ViewOnlyBadge
components/shell/          AppShell, TopBar, Sidebar, SearchBox, PilotDrawer, LiveIndicator, UnreadBadge
lib/auth/                  permissions.ts (can), session.ts (current user)
lib/supabase/              server.ts, client.ts, admin.ts, middleware.ts, types.ts
lib/domain/dates.ts        IST date helpers
lib/actions/               Server Actions (zod-validated)
lib/nav.ts                 sidebar, route titles, View only rules, Pilot prompts
supabase/                  schema.sql, policies.sql, seed.sql, cron.sql, seed-data/, tests/
scripts/                   generate-seed.ts, create-users.ts
tests/                     vitest
middleware.ts              route protection
```

## Rules for contributors

- No purple gradients, no filled pill buttons, no 999px radius on controls (`rounded-full` is 50% and only for avatars and dots), no emoji, no em dash character anywhere, no fake numbers or copy, no scroll or cursor animation.
- Buttons: white background, 1px border, 6px radius. Status chips exactly per spec 2.3, always through `StatusChip` or `StatusSelect`.
- Exactly one Pilot trigger: the button in the top bar.
- Server Components by default. Mutations are Server Actions with zod validation and an `assertCan` check.
