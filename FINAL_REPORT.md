# Cadence final report (29 Nov 2026)

All 10 phases of `CADENCE_PRODUCTION_SPEC.md` (v4) are built. The code is in `cadence/app/` and in `cadence-final.zip`. `README.md` has the setup steps for Supabase, Resend, the scheduled jobs, Pilot and Vercel.

## Results (real runs)

| Check                                                                          | Result                                    |
| ------------------------------------------------------------------------------ | ----------------------------------------- |
| `npm run build`                                                                | Pass, 0 errors                            |
| `npm run lint`                                                                 | Pass, 0 errors, 0 warnings                |
| `npm run typecheck`                                                            | Pass, 0 errors                            |
| `npm run test` (vitest)                                                        | 107 of 107 pass, 13 files                 |
| RLS smoke test (`supabase/tests/rls-smoke.sql`, Postgres 16)                   | 94 of 94 pass                             |
| Zip checked from a clean `npm ci`                                              | build, lint, typecheck and tests all pass |
| Banned characters test (em dash, en dash, emoji)                               | Pass                                      |
| End to end on a real local Supabase (Auth, PostgREST, Realtime, Storage, mail) | Pass, 0 console errors. Details below     |

Every page was opened as the Admin and as a Member: all return 200, except Today and Manage, which return 403 for a Member as the spec says. Every page has exactly one Pilot button.

## What each phase delivers

| Phase | What works                                                                                                                                                           |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Schema, RLS, seed (29 clients, 309 tasks, 8,961 Tracker cells), staff sign-in, app shell, UI primitives                                                              |
| 2     | Tracker and task drawer: virtualized grid, filters, status menu, lead then Admin approval, proof links with HTTP check, notes, Client-visible per cell, live updates |
| 3     | Weekly tables per member and Weekly links (the GBP lead's weekly plan)                                                                                                     |
| 4     | Manage: drag-and-drop reorder, Sheets-style +, personal passwords with eye, copy and key icons, View all assigned projects                                           |
| 5     | Client 360, Client reports (upload, hide from client), AI weekly messages                                                                                            |
| 6     | Client portal with 6 digit email code, the 29-client staff preview and switcher, signed report downloads                                                             |
| 7     | Team chat: channels, Create group, direct messages, Share from Cadence (live task, client and report cards), files and images, unread badges, notification sound     |
| 8     | Pilot: 9 tools, Groq then Gemini then a rule-based fallback, every change checked by `can()` on the server                                                           |
| 9     | Today, Rules & blockers, Ops & playbook, the 6 IST scheduled jobs                                                                                                    |
| 10    | Full checks, README, this report                                                                                                                                     |

## Phase 9 end to end (new since the last update)

- **Today:**
  - The greeting and the 6 cards load from one database call.
  - The Admin ticked 2 approvals and pressed A. Both Tracker cells became Done and Approved.
  - The Admin set the third to Redo from its Pending select.
  - "Show in Tracker" opens the Tracker with the Overdue filter on.
  - Month checks use the Tracker's 3rd, 6th, 9th and 12th month badges.
- **Blockers:**
  - Any staff member can add one. An empty form shows "Say what it is blocked by."
  - The Admin can change the status and owner, or resolve a blocker.
  - A Member added one, which saved with them as owner. They have no edit controls.
- **Rules:**
  - The 6 rules and 3 checklists load from the database.
  - The Admin edited a rule and the change saved.
  - A Member sees "View only".
- **Ops:**
  - Each of the 6 jobs shows its last run, OK or Failed, the next run in IST and a one-line result.
  - The page also lists the 4 broken proof links and the playbook.
  - The Admin's "Run now" ran Portal refresh: 29 portals OK.
  - A Member has no Run now button.
- **Job route:**
  - With the bearer token, all 6 jobs ran:
    - nightly sync: 108 tasks due tomorrow
    - backup: every table written to Storage
    - archive: October written to `backups/archive/2026-10/`
    - health: 4 links checked
  - Week-end carry and the monthly archive are skipped on non-run days, unless `?force=1` is added.
  - A wrong token returns 401. An unknown job returns 404.

Screenshots: `screenshots/phase3/` to `screenshots/phase10/`. Phase 10 has every page as Admin and as Member.

## Hard rules, checked

- No purple gradients. The portal's flat purple header is the one exception, as agreed.
- No filled 999px pill buttons. Buttons are white with a 1px border and a 6px radius.
- No emoji and no em or en dashes. A test enforces this.
- One Pilot button, in the top bar.
- The Done, Due and NA chevron status style is used everywhere through one component.
- Members are read-only on the Tracker, Client 360, Reports and Portals.
- No fake numbers: every count comes from the database, and Pilot answers are checked for invented numbers.
- Every permission is checked in both RLS and `lib/auth/permissions.ts`.
- Secrets are only on the server, and `.env.example` ships with empty values.
- Nothing writes to the Google Sheet "Project Management v1.01".

## Small gaps I filled without asking (easy to change)

1. **Checklists.** The spec says "Rules, checklists" but the seed had none. I seeded the 3 checklists from the approved prototype (New client, Weekly Member 1, Weekly Admin). The Admin can edit them. Ticks are a personal aid, kept in each person's browser for the current week.
2. **Blocker sample rows.** The 3 sample rows in the seed file are marked as samples, so they are not loaded. The table starts empty.
3. **Ops Run now.** An Admin can run any job by hand. It uses the same code as the cron route.
4. **Week-end carry.** Carried tasks keep their Tracker dates and gain a carry count, which moves them into the next week's table. Weekly own tasks move 7 days.

## What you need to do to go live

Nothing has been created outside this project: no GitHub repo, no Supabase project and no Vercel deploy. When you are ready:

1. Create the Supabase project. Run `schema.sql`, `policies.sql`, then `npm run db:users`, then `seed.sql` (README steps 1 to 5).
2. Set up Resend SMTP and the portal code email template in Supabase (README step 6).
3. Deploy to Vercel with the variables from `.env.example` (README step 10).
4. Add the two Vault secrets and run `supabase/cron.sql` (README step 7).
5. Paste the Groq, Gemini and Slack keys in Manage > Team, or set them as variables (README step 8).
