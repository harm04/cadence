# Round 12: Slack notifications on/off toggle

Built on the round 11 tree (the files below are the only changes; nothing else was touched). Not applied to production, not deployed.

## What it does

- New "Slack notifications" card at the top of Ops & playbook (Admins only). A master switch labelled "Slack notifications" with an On or Off label, helper text "When off, Cadence won't post any messages to Slack.", and three per-type switches: Due tomorrow reminder, Week-end carry over, Proof link health, each with its schedule.
- When the master switch is off, the per-type switches are disabled and keep their saved values.
- Each change saves at once. On failure the switch reverts and an error toast shows. On success a short toast shows, for example "Slack notifications turned off".
- `postSlack(kind, text)` now checks the switches right before the call. When off it does not call Slack, logs `[slack] skipped: Slack notifications are off (kind)` and returns `'disabled'`. `'skipped'` still means no webhook. The job summary on the Ops page shows `slack: disabled`.
- Missing row, null values or columns that do not exist yet (migration not run) count as ON. Any other read error also counts as ON with one warning in the log. Jobs never throw because of it.
- Jobs are unchanged apart from the Slack post. Carry over still moves tasks. Health still checks links and still emails the admins.
- The Manage Slack hint now reads "Reminders and health alerts". The webhook field stays in Manage.
- Webhook URL is never logged.

## Migration to run

`supabase/migrations/009_slack_toggle.sql` (idempotent, run twice locally). It adds four boolean columns to `app_settings` (all default true) and inserts the id = 1 row if missing. The same SQL is appended to the end of `supabase/schema.sql`. No new grants or policies: `app_settings` stays service role only.

## Files

New: `supabase/migrations/009_slack_toggle.sql`, `lib/ops/slack.ts`, `lib/actions/slack.ts`, `components/ops/SlackCard.tsx`, `tests/slack.test.ts`, `e2e/slack.spec.ts`, `CHANGES-round12.md`.
Changed: `lib/jobs/notify.ts`, `lib/jobs/run.ts`, `lib/supabase/types.ts`, `app/(app)/ops/page.tsx`, `components/manage/IntegrationCards.tsx`, `supabase/schema.sql`, `tests/round11.test.ts` (one assertion relaxed: schema.sql must contain migration 008, not end with it, because 009 now follows it).

## Tests

- Lint, typecheck and build clean. Vitest 307 passed (8 new in `tests/slack.test.ts`: switch logic, missing row or columns, read errors, postSlack returns disabled without calling fetch, health job still emails admins with Slack off, non-admin cannot change it). Banned character test passes.
- Playwright 108 passed, 1 skipped on the local database. The new `e2e/slack.spec.ts` (2 tests) turns the master off, reloads, checks it stayed off, turns it back on, and checks a Lead does not see the card. It resets the setting to ON afterwards. One unrelated existing test (round 4, "Test result line") failed once on timing in the full run and passed on rerun.
- Tests never call a real webhook: fetch is mocked and the URL is a fake local one.

## Notes

- I had no copy of main f85f77e or access to the repo, so I could not diff `schema.sql` against main. Against the round 11 version the only change is the appended 009 SQL. Please check the round 9b `doneOn` expression is untouched when you merge (this change does not touch it).
- Other users with Ops access do not see the card at all.
