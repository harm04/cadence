/**
 * Pilot's in-app help guide. Pilot answers "where do I find" and "how do I"
 * questions only from this text, so it never invents menus. Keep it in step
 * with lib/nav.ts: a unit test fails when a top-level route is missing here.
 */

export const NOT_IN_GUIDE = "I'm not sure; that isn't something I can see in Cadence.";

export const HELP_GUIDE = `Cadence help guide. Pages are in the left sidebar.
Work
- Today (/today, Admin only): what needs attention today, in order, including approvals waiting.
- Tracker (/tracker): one row per client, one column per task. Click a cell to mark Done, Due or NA, or to open the task drawer for proof links, comments and approval. Filter chips above the table (All, Done, Due, NA, Not marked, Overdue) filter the cells.
- Weekly tables (/weekly; Team Members see "My weekly table"): each person's tasks for the week with proof links. "+ Add this week's" starts a new week.
- Weekly links (/weekly-links): proof links added in the weekly tables, in one list.
- Team chat (/chat): channels, groups and direct messages for the team, with file attachments. Chat sound is on by default for everyone; the Sound on/off button in the Team chat header turns it off or on. Desktop notifications: on every page, a banner under the top bar asks once; press Enable and allow them in the browser. If it was dismissed, press Turn on notifications in the chat header or allow them in the browser's site settings.
Clients
- Client 360 (/clients): one client's details on a single page (open it from the client list). Details and links shows the client's Services (an Admin or anyone who may edit clients can add or remove them there too) and the Data sheet and Drive folder links; an Admin or anyone who may edit clients can set or change them there with Set or Change. There is no portal link there; the portal link is in Manage > Clients and in Client portal.
- Client reports (/reports): monthly report PDFs per client. Upload a report here.
- Client portal (/portal-preview): preview what a client sees (Signed in view and the Sign-in screen), and the portal link at the top.
Team
- Rules & blockers (/rules): how the tracker works, checklists and what is blocked.
- Ops & playbook (/ops): automatic jobs, their health, and the playbook for when something breaks.
- Manage (/manage, Admin only) has three tabs. Clients: newest client ID at the top (PXL-030 above PXL-029); add, edit and archive clients; a Services column (chips; add from the + Service dropdown, x removes one; Website, Website SEO, Google SEO, Meta Ads, Google Ads, Review Consultation, Walk-in consultation, Influencer guidance consultation; also optional in the Add client form), a portal email column (the Data sheet and Drive folder links are not here; they are set in Client 360); the Copy portal link icon beside the portal email; Assigned team chips, where the x removes an assignment and a toast offers Undo. Tasks: the master task list and phases, owners and day offsets. The When column is typed text: Day N, By Day N or Days A-B, for example "Day 5", "By Day 10" or "Days 31-40" (optionally followed by "after onboarding"), and saving it sets Start and End to match; changing Start or End rewrites When. Team: members and roles, passwords (an Admin sets or resets a member's password with the key icon), and the AI keys with a Test button.
- Old /settings links go to Manage > Team.
Client portal link
- Clients sign in at the app address followed by /p with their portal email, then a 6-digit code sent by email. In Manage > Clients, the Copy portal link icon (a link symbol) beside a client's portal email copies that link with the email prefilled. It is disabled until a portal email is added. Client portal shows the link too.
Hiring
- Hiring (/hiring, Admins and people on a hiring team only): openings with a pipeline board, candidates, interviews, scorecards, offers and analytics. Admins also see Import (CSV or Google Sheet) and Hiring settings (/hiring/settings): the hiring sender (Google Workspace or Gmail SMTP with an app password, or Resend) must be verified there before any hiring email can go out. Hiring settings also hold the email templates (two-pane editor with a live preview, Save, Reset to default, Send test to me) and the Offer letter card (company details, logo, signature, letter wording and a sample PDF). Each opening has interview rounds (Interview round 1, 2 and so on; add one with Add interview round in the opening's stages); every interview is scheduled for a round and each round has its own scorecard. Interviewers see only the candidates assigned to them and cannot see salary. Pilot can show a pipeline, find a candidate, list today's interviews and the scorecards you owe, and open an email draft for you to review; it never sends hiring email, moves candidates or makes offers.
Roles
- Admin can change anything and sees Today and Manage. A Team Member works on their own weekly table and tasks they own. A Lead approves other people's finished tasks before they count as Done, except tasks owned only by Admins.
The top bar has the search box and the Pilot button. It no longer has a LIVE or Connecting indicator; pages update by themselves.
Pilot
- Pilot (this assistant) answers questions about live data and can make a few changes through the tools. It does not give directions beyond this guide.`;

export const GUIDE_RULES = [
  'For "where do I find", "how do I" and "how to use Cadence" questions, answer only from the help guide below, in a few short sentences, naming the page and its path.',
  `If the guide does not cover it, reply exactly: ${NOT_IN_GUIDE} Never invent pages, menus, tabs or buttons.`,
  HELP_GUIDE,
].join('\n');

/** "how to use cadence", "help", "what can I do here", "getting started" and the like. */
export function isOnboardingQuestion(raw: string): boolean {
  const t = raw
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return false;
  if (/^(help|help me|hi|hello|hey|start|get started|getting started|guide|tour|walkthrough|walk me through|onboarding|what is this|what is cadence)( please)?$/.test(t)) return true;
  const data = /\b(how many|which|who|what is due|overdue|due this)\b/.test(t);
  if (data) return false;
  return (
    /\b(use|using|start|navigate|learn)\b.*\b(cadence|this app|this tool|this)\b/.test(t) ||
    /\bwhat (can|could|do) (i|we) (do|use|see) (here|in cadence|in this app)\b/.test(t) ||
    /\bwhat can (you|pilot) do\b/.test(t) ||
    /\bgetting started\b|\bwalk me through\b|\bhow does (cadence|this app|this) work\b/.test(t)
  );
}

export const WALKTHROUGH = `Here is how Cadence is laid out. Everything is in the left sidebar.
- Today: what needs attention today, in order (Admin only).
- Tracker: every client against every task; click a cell to mark Done, Due or NA, or open the task drawer.
- Weekly tables: each person's tasks for the week, with proof links.
- Weekly links: all proof links from the weekly tables in one list.
- Team chat: channels, groups and direct messages.
- Client 360: one client's details on a single page.
- Client reports: monthly report PDFs for each client.
- Client portal: preview what a client sees, and copy the portal link.
- Rules & blockers: how the tracker works, checklists and what is blocked.
- Ops & playbook: automatic jobs, their health and what to do when something breaks.
- Manage: clients, the master task list and the team, plus AI keys (Admin only).
- Hiring: openings, candidates, interviews, scorecards and offers (Admins and hiring teams only).
Ask me about live data, such as which tasks are overdue or how a client is doing.`;

/** Numbers that appear in the guide ("Day 5", "Days 31-40", "PXL-030", "360", "6-digit"). A how-to answer may repeat them. */
export function guideNumbers(): Set<string> {
  return new Set((HELP_GUIDE + WALKTHROUGH).match(/\d+/g) ?? []);
}

/** "how do I ...", "where do I / can I find ...", "how to ...", "what does ... do": questions the guide answers. */
export function isHowToQuestion(raw: string): boolean {
  const t = raw.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/\b(how many|how much|how long)\b/.test(t)) return false;
  return /\b(how (do|can|should|would|does|to|is|are)|where (do|can|should|is|are|to)|what (does|is the) .* (do|mean|for)|which (page|tab|screen|button|menu)|steps? to)\b/.test(t);
}
