# Cadence: QA round 1 fixes

Base: `cadence-main-latest.zip` (GitHub main). Every item from `CADENCE-QA-FIXES.md` (1 to 30, the Security/Ops list) and the follow-ups 31 to 34 is fixed and covered by an automated test.

## Before you deploy

1. **Run the SQL migration.** In the Supabase SQL editor, run `supabase/migrations/001_qa_round1.sql` once. It is safe to run again. It adds indexes, updates functions, adds the report delete and chat edit rules, adds the case-insensitive unique client name index, and fixes function grants. If two active clients already share a name, it skips that one index and says so: rename or archive one in Manage, then run the file again.
2. **Vercel region.** In Vercel > Project > Settings > Functions, set the function region to the one closest to your Supabase project (for example `bom1` for Mumbai). Most of the slowness in item 14 was round trips between regions.
3. **Supabase JWT signing keys (recommended).** In Supabase > Project Settings > JWT Keys, switch to asymmetric signing keys. Sessions are now checked with `getClaims()`, which verifies locally with those keys and skips a network call on every page.
4. **Scheduled jobs.** If not done yet, follow README section 7: it now has exact, repeatable steps for the two Vault secrets (`cadence_app_url`, `cadence_cron_secret`) and `supabase/cron.sql`.
5. **Uptime check (optional).** Point a monitor at `/api/health?deep=1`. It returns 503 if Supabase Auth is unreachable.
6. **Saved passwords that cannot be shown.** If a password was saved with a different display key (for example during seeding), Show now says so plainly and offers Reset. Reset sets a new one that Show and Copy can read.

No new environment variables. `.env.example` is unchanged and still empty.

## Items

| # | What changed | Tests |
| - | ------------ | ----- |
| 1 | Admins can set and show passwords again: execute is granted to signed-in users (the function checks for Admin itself) and revoked from anon and public. Auth and database errors read as sentences. A failed action returns `ok: false` with a message that the UI always shows (server actions answer HTTP 200 by design, so the result object carries the failure). | unit, RLS, e2e |
| 2 | Add member is one step: account, profile and display password together. On a partial failure it says exactly what was saved. The dialog closes on success. | e2e |
| 3 | Manage lists update at once (optimistic rows that take the saved row from the server). Buttons are disabled while saving, so a double click adds one row. | e2e |
| 4 | Task drawer: detail loads through a GET route in parallel with other work, is prefetched on hover, and is cached. Status, client-visible, links and comments update at once with a pending state. Send is disabled while a comment is sending, so a double Enter adds one comment. | unit, e2e |
| 5 | Saves are queued per field and only the newest answer is applied, so quick on/off toggles end where the screen shows. Realtime echoes are ignored while a change is in flight. | unit, e2e |
| 6 | Manage > Tasks has an "Add phase" button that adds a phase with its first task. | e2e |
| 7 | Every dialog is portaled to `<body>` with a full-window overlay (Add rule, Create group and the rest). Saves show "Saving". | e2e |
| 8 | A Tracker cell can go back to "-" and stays there (stale responses are dropped). | e2e |
| 9 | Task day windows: start after end and negative days are refused and the cell reverts to the stored value. Owner is a select of team members. "When" is chosen from labels that match the days. | unit, e2e |
| 10 | Validation messages are human ("Use 120 characters or fewer.") and the field reverts on a refused change. Limits match the database. | unit, e2e |
| 11 | Duplicate client names are blocked inline and in the database, ignoring case and spaces. | unit, e2e |
| 12 | Toasts name the record as it is after the change. | e2e |
| 13 | Archive clients and tasks, deactivate members, all with a confirm dialog and Undo. Archived items leave lists and the portal and can be restored. Chat messages can be edited and deleted (see 32). | e2e, RLS |
| 14 | Faster everywhere: 17 new indexes on unindexed foreign keys and filter columns; session check and queries run in parallel on every page; `getClaims()` instead of a network user lookup; the middleware skips the profile query for server actions and client navigations; loading skeletons; search is a debounced GET with cancel and a cache; the drawer uses a GET route. | e2e (page load budget) |
| 15 | Pilot has no made-up example names anywhere (prompt chips included). Without an AI key it answers counts (clients, tasks, phases, team), overdue tasks and "how is client X doing" from the database, and otherwise says AI is not configured and what it can answer. | unit, e2e |
| 16 | Client 360 and the Reports upload dialog open on the client you last worked on (Client 360, a Tracker cell, a report or a weekly message), not the newest client. | unit, e2e |
| 17 | A new report row and a new Weekly links week show at once. "+ Add this week's" shows "Adding this week" and a toast. Every Weekly links edit confirms with a toast. A task added in Weekly is highlighted when it arrives. A live refresh no longer resets a half-filled upload form. | unit, e2e |
| 18 | Create group shows what the name becomes as you type ("Shows as #qa-bad-name" and why) and flags an existing channel name before you press Create. | unit, e2e |
| 19 | The sidebar Sign out button has a fixed size and place and says "Signing out" while it works. | e2e |
| 20 | Add member validates the email inline (format and already used) and keeps the button disabled until it is valid. | e2e |
| 21 | A refused proof link keeps the typed text and shows why under the field. | e2e |
| 22 | Tables use the page height with minimum column widths; long headers have tooltips; empty Assigned team shows "+ Assign"; empty tables say so. | e2e |
| 23 | "v1.01" removed from the Weekly pages; one "Add first phase & task" button; correct plurals; client team chips show the full name. | unit, e2e |
| 24 | "All" counts cells like the other chips. Tracker filters live in the URL and survive a reload. | unit, e2e |
| 25 | The "No checklists yet" state sits in a card with Add checklist. The blocker error clears when you type, reopen the form or save. | unit, e2e |
| 26 | The Pilot "You" label no longer collides with the text (the bubble shared a class with the sidebar). | unit, e2e |
| 27 | Branded 404 with Back and "Go to the Tracker". `/settings` goes to Manage > Team. | e2e |
| 28 | Dialogs focus the first field, not Close; confirm dialogs focus Cancel. | e2e |
| 29 | Portal: "Send code" is a standard white button and LIVE an outline badge. Sign-in validates empty and invalid emails inline. LIVE starts as "Connecting" instead of "not connected yet". | e2e |
| 30 | Clients are sorted oldest first everywhere, so a new client appears at the bottom. | e2e |
| 31 | Proof links have one source: a link added in the Tracker drawer shows in that task's Weekly row live, and removing it removes it in both. | e2e |
| 32 | Chat attachments open in an in-app preview: images in a lightbox, PDFs in a viewer, other files as a card with size and Download. You can edit your own messages (marked "(edited)", live for everyone) and delete them after confirming, which also deletes their stored files. A database trigger keeps an edit to the text only. | unit, RLS, e2e |
| 33 | Reports: Delete report for Admins and Leads, with a confirm dialog. It removes the row (so the portal stops showing it at once) and the stored PDF. | unit, RLS, e2e |
| 34 | Manage > Team: Show, Copy and Reset work for Admins with clear success and error states (Copy works in Safari too; a password saved with another key says to use Reset). Non-admins never see passwords or the controls. | unit, RLS, e2e |

### Security and Ops

| Item | What changed | Tests |
| ---- | ------------ | ----- |
| Function grants | `anon` and `public` can run none of our functions; signed-in users only the ones the app calls; internal helpers only the server. | RLS |
| robots.txt and headers | `robots.txt` disallows everything. CSP built from the Supabase origin, plus X-Frame-Options, X-Robots-Tag noindex, Referrer-Policy, Permissions-Policy, COOP and HSTS. | e2e |
| `/api/health` | `{ ok, time }`; `?deep=1` also checks Supabase Auth. | e2e |
| Cron | README has exact, repeatable steps; `cron.sql` stops early if the Vault secrets are missing and removes retired jobs. | |
| Session expiry | An expired session goes to sign-in with "Session expired, sign in again" and keeps `?next`. Server actions say "Reload the page to sign in; nothing was changed." | e2e |

Real person names were removed from copy: approval errors say "a Lead or Admin".

## SQL

- `supabase/migrations/001_qa_round1.sql`: the only migration. Run it once on the existing project (see above).
- `supabase/schema.sql` and `supabase/policies.sql` already include the same changes for a fresh project.
- Note: the migration also sets a default privilege so new functions created later are not executable by PUBLIC. Grant execute explicitly in any future function you add for the app.

## Tests and results

| Check | Command | Result |
| ----- | ------- | ------ |
| Build | `npm run build` | passes |
| Typecheck | `npm run typecheck` | passes |
| Lint (em dash rule kept) | `npm run lint` | passes |
| Unit | `npm run test` | 141 passed |
| RLS and rules | `npm run test:rls` | 105 checks passed |
| End to end | `npm run test:e2e` | 42 passed |

New test files: `tests/qa-round1.test.ts`, more cases in `tests/pilot.test.ts`, QA checks at the end of `supabase/tests/rls-smoke.sql`, and `e2e/` (`manage`, `tracker`, `reports`, `weekly`, `chat`, `rules`, `pilot`, `shell`). The end-to-end tests run against a local build and the local Supabase database only; README > Commands explains how.
