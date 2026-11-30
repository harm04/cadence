# Cadence: QA round 2 fixes

Base: the round 1 tree (main 0400214). Only the eight round 2 items changed.

## Before you deploy

1. **Run the SQL migration.** In the Supabase SQL editor, run `supabase/migrations/002_qa_round2.sql` once. It replaces two functions (`weekly_table` and `log_mutation`), so it is safe to run again. `001` is already applied and unchanged.
2. No new settings, environment variables or packages.

## Items

| # | Cause | Fix | Tests |
| - | ----- | --- | ----- |
| 1 | The Sign out tooltip was centred over a button at the right edge of the sidebar, so it stuck out and made the sidebar scroll sideways. | The tooltip opens to the left, inside the sidebar, and the sidebar can no longer scroll sideways. The tooltip is out of layout. | unit, e2e (no scrollbar, button and user block do not move) |
| 2 | Today counts the Monday to Sunday week (30 Nov to 6 Dec). Weekly read only the calendar month, so tasks due on 30 Nov were missing from the December table. Tasks added through Add phase are due on each client's onboarding date, so many of them fall in that gap. | `weekly_table` also reads the current Monday to Sunday week when it touches the month, and the table puts those rows in the first or last week of the month. Weekly now lists every task Today counts. The Weekly month grouping is unchanged for all other days. | unit, RLS (2 checks), e2e (a task due on the first and on the last day of the week shows in both months) |
| 3 | The list is right to include a task whose owners are all Admins as soon as proof is attached (there is no Lead step for those, the rule from the original spec), but it said "Lead already approved". | The heading says the Lead step is done or not needed, and every row says which: "Lead approved", "No Lead step (Admin task)" or "Lead step pending". Nothing else changed in the logic. If you would rather Admin tasks wait for a manual Lead step too, that is a rule change, not a wording one: tell me. | unit, e2e |
| 4 | The header printed the count without a plural check. | Uses the shared plural helper: "1 member", "3 members". | unit, e2e |
| 5 | Add member and Add phase waited for the server before showing anything. Report upload showed nothing while the PDF went up. | Add member and Add phase show the row at once, dimmed and not editable until the server answers, then it is replaced by the saved row. If the server refuses, the row is removed, the form comes back with what was typed, and the reason shows in a toast. Report upload shows "Step 1 of 2: uploading name.pdf (size)", then "Step 2 of 2: saving the report", with a progress bar, a disabled Cancel and button labels that change. The save also does its two checks in parallel. | e2e (row within 1 s, refused add restores the form, progress during a slowed upload) |
| 6 | The error was part of the cell, so a narrow column wrapped it to many lines and grew the row. | The message floats under its cell, with a border, as wide as its text (up to 280px). Row height and the rows below do not move. | unit, e2e (row height and neighbour position) |
| 7 | Every change wrote its own log row. | In `log_mutation`, a change to Client-visible or Status by the same person on the same cell within 60 seconds folds into the previous entry: it keeps the first "before" and the last "after", and it is removed when the value ends where it began. | RLS (3 checks), e2e (five toggles, one entry with the final value; one more toggle removes it) |
| 8 | The person page loaded a full weekly table for every tab (8 database calls) just to print the counts on the tabs. | It loads only the person's own table before the page shows. The other tabs' counts fill in a moment later and are remembered while you move between tabs. Locally the page opens in about the same time as Rules and Manage. | unit, e2e (opens within 2 s, counts fill in) |

## SQL

- `supabase/migrations/002_qa_round2.sql`: `weekly_table` (item 2) and `log_mutation` (item 7).
- `supabase/schema.sql` has the same two functions for a fresh project.

## Tests and results

| Check | Command | Result |
| ----- | ------- | ------ |
| Build | `npm run build` | passes |
| Typecheck | `npm run typecheck` | passes |
| Lint (em dash rule kept) | `npm run lint` | passes |
| Unit | `npm run test` | 149 passed |
| RLS and rules | `npm run test:rls` | 110 checks passed |
| End to end | `npm run test:e2e` | 52 passed |

New: `e2e/round2.spec.ts`, a "QA round 2" block in `tests/qa-round1.test.ts`, and five checks at the end of `supabase/tests/rls-smoke.sql`.

Round 1 notes are in the earlier CHANGES.md.
