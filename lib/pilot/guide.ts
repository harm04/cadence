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
- Team chat (/chat): channels, groups and direct messages for the team, with file attachments and a Sound on/off toggle.
Clients
- Client 360 (/clients): one client's details on a single page (open it from the client list). There is no portal link there; the portal link is in Manage > Clients and in Client portal.
- Client reports (/reports): monthly report PDFs per client. Upload a report here.
- Client portal (/portal-preview): preview what a client sees (Signed in view and the Sign-in screen), and the portal link at the top.
Team
- Rules & blockers (/rules): how the tracker works, checklists and what is blocked.
- Ops & playbook (/ops): automatic jobs, their health, and the playbook for when something breaks.
- Manage (/manage, Admin only) has three tabs: Clients (add, edit, archive clients, portal email, Copy portal link), Tasks (the master task list and phases, owners, day offsets), Team (members, roles, passwords, and the AI keys with a Test button).
- Old /settings links go to Manage > Team.
Client portal link
- Clients sign in at the app address followed by /p with their portal email, then a 6-digit code sent by email. In Manage > Clients, "Copy portal link" beside a client's portal email copies that link with the email prefilled. It is disabled until a portal email is added. Client portal shows the link too.
Roles
- Admin can change anything and sees Today and Manage. A Team Member works on their own weekly table and tasks they own. A Lead approves other people's finished tasks before they count as Done, except tasks owned only by Admins.
Pilot
- Pilot (this assistant) answers questions about live data and can make a few changes through the tools. It does not give directions beyond this guide.`;

export const GUIDE_RULES = [
  'For "where do I find", "how do I" and "how to use Cadence" questions, answer only from the help guide below, in a few short sentences, naming the page and its path.',
  `If the guide does not cover it, reply exactly: ${NOT_IN_GUIDE} Never invent pages, menus, tabs or buttons.`,
  HELP_GUIDE,
].join('\n');
