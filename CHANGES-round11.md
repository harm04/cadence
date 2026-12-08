# Round 11: Hiring follow-ups

Built on main d084a0c. cadence-round11.zip holds only changed and new files (79 files, including package.json and package-lock.json). No images are committed. Two files are deleted: `lib/hiring/pdf.ts` and `lib/hiring/templates.ts` (delete them from your copy).

## What was built

1. **Google SMTP sender.** Hiring settings, Sender has a type choice: Google Workspace or Gmail (SMTP), the default, or Resend. SMTP uses smtp.gmail.com on port 465 with the company mailbox and a Google app password. The page lists the four steps to make the app password. "Verify and send test" checks the login and sends one test mail to the signed-in Admin only. The password is stored encrypted, only its last four characters are shown, and it never reaches the browser, logs, errors or audit rows. Changing the address, the password or the type makes the sender unverified again. The sender gate is the same for both types. Sends are one at a time with a short pause. A daily guard of 400 emails keeps the mailbox under Google's limit: the rest stay Queued and the Hiring tick reports how many are waiting.
2. **Real HTML emails.** One renderer (`lib/hiring/emailHtml.ts`) builds the HTML and the plain text, and both the preview and the send use it. Table layout, inline styles, escaped values, links turned into links, optional button, footer with the company name, address and website that are set. The confirm token now carries a hash of every recipient's final subject, text and HTML, so what you confirm is exactly what is sent.
3. **Assignment removed, interview rounds added.** Default stages are Applied, Screen, Interview round 1, Interview round 2, Offer, Hired, Rejected. "Add interview round" adds the next round before Offer. Scheduling needs a round, the round name shows in the interview list, the invite, the email and the scorecard. Each round uses its own scorecard template. Existing Assignment stages become "Interview round N" in the migration, existing interviews are linked to a round, and the old Assignment and Test email templates are deleted when unmodified or converted to custom templates when edited.
4. **Offer letter rebuilt.** A server-made 2 page A4 PDF (pdf-lib, Poppins and Inter bundled with their licences, rupee sign supported). New settings card, Hiring settings, Offer letter: company details, logo and signature upload (PNG or JPEG, up to 1 MB, at least 100 pixels), signatory, defaults, and editable wording with field chips, term on and off, reorder, Reset, and a live sample PDF. Offer form fields are position, amount in rupees (shown as ₹1,20,000/-), joining date, working days and hours, probation, notice, acceptance days, issue date, valid until, signatory, candidate address. "Preview PDF" shows the real file. Sending is blocked with a plain list when a company detail, logo or signature is missing, and nothing is queued.
5. **Two pane email template editor.** Left: five groups (Interview invite, Reschedule, Rejection, Offer, Custom) with what each is used for. Right: Subject, Heading, Body, optional Button (label plus Offer link or Interview link), field chips that insert at the cursor, a Desktop and Mobile preview of the real HTML, a plain text view, Save (disabled when clean), Reset to default for built-ins, Delete for custom ones only, a discard guard, and "Send test to me". The Kind dropdown and the Test email template are gone.
6. **Offer and reminder emails attach the PDF.** Both senders attach it. The reminder attaches the same stored PDF with a fresh link and the old link stops working. The public offer page shows the new details and a "Download letter (PDF)" link. `/offer/[token]/pdf` streams the PDF only while the token is valid and the offer is open, and returns 404 otherwise.

## Admin must do

1. Run `supabase/migrations/008_hiring_round11.sql` in Supabase (safe to run twice). The same SQL is appended to `supabase/schema.sql`.
2. In Google: turn on 2-Step Verification for the company mailbox, create an app password named "Cadence hiring", paste it in Hiring settings, Sender, press "Save sender", then "Verify and send test". Hiring emails stay off until this shows Verified. Sending from Resend still works if you pick Resend and verify the domain.
3. Fill Hiring settings, Offer letter: company email, phone, address, website, signatory name and title, and upload the logo and the signature. Offers cannot be sent until these are set.
4. Check the company address and website: they appear in every email footer.
5. Install packages (`npm ci`). New dependencies: nodemailer, pdf-lib, @pdf-lib/fontkit. `next.config.ts` includes the bundled fonts in the server build.
6. Only if you use Resend: the webhook setup from round 10 is unchanged. SMTP has no delivery tracking.

## Decisions

- SMTP is the default type for a new setup.
- The company block in the offer PDF header is right aligned to the margin instead of a fixed x of 467. It looked better with long addresses.
- `/api/hiring/brand/logo` is a deliberate public route. Email clients cannot send a login, so the logo in every email loads from it. It serves only the logo (404 when none is set), with a 5 minute cache. The signature and every other file stay private (service role only).
- An edited built-in offer template keeps its own button settings; the body also keeps the offer link line, so the link is there even in plain text.
- The recipient is skipped when any field they need, including a button link value, is empty, as before.
- `email_sends.sent_at` was added so the 400 a day guard can count real sends.
- Each interview round uses the existing scorecard template per stage (chosen in the stages editor). There is no new scorecard template editor.
- The offer form no longer asks for the company name. It comes from Offer letter settings.
- Fixed while testing: after uploading or removing a logo the settings card did not show the new image until a reload.

## Not done (as agreed)

No bounce parsing, no automatic offer expiry reminders, no per-user mailbox, no DNS automation, no Google OAuth, no e-signature.

## Tests

- Vitest: 299 passed (new `tests/round11.test.ts`, `tests/hiring.test.ts` updated). Includes the banned dash scan.
- RLS smoke: all 181 checks ok, 0 failed. New block covers sender secret columns, offer_letter_settings (Admin only), branding files unreadable from browser roles, the migration run twice, interviews.stage_id, template keys.
- Playwright: 107 passed, 1 skipped (the existing skip in round 2 when the seed has no admin-only task). New `e2e/round11.spec.ts` has 14 tests: SMTP wrong then right password, one test mail to the Admin, password never in the page or audit rows, re-verify after address or password change, default stages, Add interview round, scheduling with a round and the .ics, separate scorecards per round, template editor, button rule, offer letter settings, blocked send, SMTP offer with PDF, reminder with the same PDF and a fresh link, Resend offer with PDF. `e2e/round10.spec.ts` updated for rounds, the sender type and the new offer form.
- Lint, typecheck and `npm run build` are clean. Fake servers: Resend on port 4010, SMTP on 4025 (control on 4026). No real email is sent in any test. The fake secret is `test-app-password-0000`.
