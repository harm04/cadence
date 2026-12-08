# Round 10: Hiring (internal ATS)

Built on main ac0ab6d. The monthly report feature is skipped, as asked. No new npm packages.

## What you need to do

1. Run `supabase/migrations/007_hiring.sql` in the Supabase SQL editor. It is safe to run twice, and it is also folded into `supabase/schema.sql`. It creates the Hiring tables, the private buckets `hiring-resumes` and `hiring-offers`, the policies, the audit triggers and the retention functions. It also adds the job key `hiring_sender_check`.
2. Run `supabase/cron.sql` again so the new 30 minute job `cadence_hiring_sender_check` is scheduled (it calls the same cron route as the other jobs).
3. Optional: add `RESEND_WEBHOOK_SECRET` in Vercel, and add a Resend webhook that points to `/api/hiring/email-webhook` (events: delivered, bounced, complained). `RESEND_HIRING_API_KEY` and `HIRING_CONFIRM_SECRET` are optional too. All three are listed, empty, in `.env.example`. `RESEND_API_URL` is for the local tests only; leave it empty.
4. Open Hiring, then Hiring settings, and set the hiring sender. There is no default address. Until the domain is verified, no hiring email can go out.

## What was built

- New sidebar section Hiring, shown to Admins and to people who are on a hiring team (database check `has_hiring_access`). Everyone else is sent to the Forbidden page and never sees the link.
- Screens: overview, openings (new and edit with a stages editor), pipeline board (drag or use the Move to menu, SLA marker, bulk bar with Move, Email, Reject, Tag, Export, and a list view with filters), import wizard, candidates, candidate profile (Overview, Resume, Interviews, Scorecards, Emails, Notes, Offer, History), interviews, analytics, Hiring settings, and the public offer page `/offer/[token]`.
- Permissions: `hiring.view`, `hiring.manage`, `hiring.move`, `hiring.email`, `hiring.score`, `hiring.offer.approve` in `can()`. Admins do everything. A hiring manager or coordinator can view, move, email, score and draft offers. An interviewer sees only candidates assigned to them, and their own scorecard until it is submitted.
- Hiring sender: `/hiring/settings` (Admin). Sender name, address, reply-to, optional dedicated Resend key (stored encrypted, only the last 4 characters are shown), the Resend domain add and verify flow, a DNS table with Copy buttons, Check DNS now, and a test email that goes only to the signed-in Admin. The cron job rechecks a pending domain every 30 minutes for 72 hours. Changing to a different domain resets it to pending. `sendHiringEmail` and every bulk, offer and invite send refuse with `SENDER_NOT_VERIFIED` until the sender is verified. The UI shows the banner "Hiring emails are off until a hiring sender is verified. Open Hiring settings." and disables the send buttons.
- Bulk email: merge fields, per recipient preview, a confirm step that lists who is included and who is left out and why (no email, bounced, already rejected, missing merge value), sent in chunks of 50. The confirm token is a signed hash of the exact recipients and content. If anything changes, or the sender changes, it stops and asks for a new review. Pressing confirm twice cannot send twice.
- Bounce handling: the webhook verifies the Svix signature, updates `email_sends` (delivered, bounced, complained), tags bounced candidates `email-bounced` and skips them in later sends.
- Import: CSV file, pasted CSV or a Google Sheet link, column mapping with guesses, duplicate review (Merge, Skip, Create new), consent basis required, undo for 24 hours.
- Interviews: conflict check for panel and candidate, invite preview, calendar files (REQUEST, CANCEL, same UID with SEQUENCE up on reschedule), panel invites, Completed and No show.
- Scorecards: ratings 1 to 4, autosaved draft, submit locks it. Other people's scorecards stay hidden until you submit yours.
- Rejections: reason, optional email (default on), held for 24 hours by default (editable, 0 sends right away), preview and confirm, Undo restores the candidates and cancels emails that have not gone out.
- Offers: draft, PDF preview, submit, Admin approves (database enforced), send with the PDF and a single use link, remind, withdraw, versions. The link token is random, only its SHA-256 is stored, it expires on the offer date, and it works once.
- Hire to onboarding: marks Hired and shows the prefill and your checklist from Ops & playbook. It never creates a sign-in.
- Retention: the 30 minute job anonymises non-hired candidates past `retain_until` (default 12 months after they were added, editable) and deletes their resume file. Admins also have Delete candidate data on a profile.
- Pilot: new read tools `hiring_pipeline`, `candidate_lookup`, `interviews_today`, `pending_scorecards`, `hiring_funnel` and draft tools `draft_email` (opens the composer pre-filled for you to review) and `summarise_candidate` (a plain summary of the record). Pilot never sends email, moves a candidate or makes an offer, and it does not score or rank anyone. The help guide has a Hiring entry.

## Decisions I made (tell me if you want any changed)

- Salary lives in its own tables, `candidate_comp` and `opening_comp`, so row level security can hide it from interviewers. `candidates_safe` joins the candidate figures back for people allowed to see them. Interviewers can see an opening's title and stages for candidates they interview, never its salary band.
- Import needs a name and either a valid email or a phone number (the spec said name and email only; this lets phone-only sheets in).
- Duplicate defaults: same email or phone merges, a similar name and company creates a new candidate, a repeat inside the file is skipped. You can change each row.
- One job key, `hiring_sender_check`, runs the sender recheck, the queued email dispatch, offer expiry and retention. It shows as "Hiring mail" on Ops & playbook.
- A reminder on a sent offer issues a fresh link and the old link stops working. Automatic reminders before expiry are not built; the Send reminder button is.
- Rejection emails and the ones you confirm with a delay are sent by the 30 minute job, so a delayed email can go out up to 30 minutes late.
- Opening team: an Admin is a hiring manager everywhere. Coordinators can schedule and email but not approve or see salary.

## Not done

- No automatic offer reminder or expiry email to the candidate. Expiry is enforced when the link is opened and by the job.
- No Google Sheet write. The sheet import only reads, and only for sheets shared "Anyone with the link can view".

## Tests

- Vitest: 262 (new: CSV, mapping, duplicates, merge fields, ICS, sender gate, confirm token, recipients and bounce exclusion, offers and PDF, retention, scorecards, analytics, Svix, permissions, navigation, Pilot, banned characters in templates and migration).
- RLS smoke: every Hiring check passes (interviewer sees only assigned candidates and no salary, scorecards blind until own submitted and locked after, no role sees nothing, only an Admin approves offers or reads the sender, the key column is unreadable, anonymise is service only).
- Playwright: `e2e/round10.spec.ts`, 11 tests, with a fake Resend (`e2e/mock-resend.mjs`, port 4010; `playwright.config.ts` starts it and starts the app with `RESEND_API_URL`). If you start the app yourself, start it with `RESEND_API_URL=http://127.0.0.1:4010`.
