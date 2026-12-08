import { findService } from '@/lib/clients/services';
/**
 * Pilot tools (spec 7) and a rule-based reader for plain requests. The rule
 * reader is the fallback when no AI key is set or the AI is down, so the main
 * prompts on every page still work. Pure, so it is unit tested.
 */

export const TOOL_NAMES = [
  'get_counts',
  'get_client_summary',
  'list_clients_by_service',
  'get_todays_tasks',
  'get_overdue',
  'get_broken_links',
  'get_at_risk_clients',
  'get_missing_reports',
  'set_tracker_status',
  'assign_client',
  'unassign_client',
  'add_evidence_link',
  'add_member_task',
  'hiring_pipeline',
  'candidate_lookup',
  'interviews_today',
  'pending_scorecards',
  'hiring_funnel',
  'draft_email',
  'summarise_candidate',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolCall {
  name: ToolName;
  args: Record<string, string | undefined>;
}

const STATUS = /\b(done|due|na|n\/a|clear)\b\.?$/i;

export function parseIntent(raw: string): ToolCall | null {
  const text = raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[?!]+$/, '');
  const t = text.toLowerCase();

  const sv = /^(?:which|what|list|show)(?: me)?(?: all)?(?: the)? clients?(?: (?:have|has|with|on|using|get|use))\s+(.+)$/i.exec(text) ?? /^clients? (?:with|on|using)\s+(.+)$/i.exec(text);
  if (sv && findService(sv[1] ?? '')) return { name: 'list_clients_by_service', args: { service: sv[1] ?? '' } };

  const hp = parseHiringIntent(text);
  if (hp) return hp;

  let m = /^(?:please )?(?:mark|set)\s+(.+?)\s+(?:as\s+|to\s+)?(done|due|na|n\/a|clear)\.?$/i.exec(text);
  if (m) return { name: 'set_tracker_status', args: { target: m[1], status: normStatus(m[2] ?? '') } };

  m = /^(?:please )?(?:unassign|remove)\s+(.+?)\s+from\s+(.+?)\.?$/i.exec(text);
  if (m) return { name: 'unassign_client', args: { client: m[1], member: m[2] } };

  m = /^(?:please )?assign\s+(.+?)\s+to\s+(.+?)\.?$/i.exec(text);
  if (m) return { name: 'assign_client', args: { client: m[1], member: m[2] } };

  m = /^(?:please )?add\s+(?:a\s+)?(?:proof\s+)?link\s+(https?:\/\/\S+)\s+(?:to|on|for)\s+(.+?)\.?$/i.exec(text);
  if (m) {
    const url = m[1];
    let rest = (m[2] ?? '').replace(/\s+task$/i, '');
    let member: string | undefined;
    const own = /^(my|([A-Za-z][\w ]*?)['’]s)\s+(.+)$/i.exec(rest);
    if (own) {
      member = own[1]?.toLowerCase() === 'my' ? 'me' : own[2];
      rest = own[3] ?? rest;
    }
    return { name: 'add_evidence_link', args: { url, member, target: rest } };
  }

  m =
    /^(?:please )?add\s+(?:a\s+)?task\s+(.+?)(?:\s+for\s+(.+?))?\s+to\s+(my|[A-Za-z][\w ]*?['’]s)\s+(?:weekly\s+)?table(?:\s+(?:by|due)\s+(.+?))?\.?$/i.exec(
      text,
    );
  if (m) {
    const who = (m[3] ?? '').toLowerCase() === 'my' ? 'me' : (m[3] ?? '').replace(/['’]s$/i, '');
    return { name: 'add_member_task', args: { title: m[1], client: m[2], member: who, due: m[4] } };
  }

  const today = parseTodaysTasks(text);
  if (today) return { name: 'get_todays_tasks', args: { member: today } };

  if (/\bhow many\b/.test(t) && /\boverdue\b/.test(t)) return { name: 'get_overdue', args: {} };
  // Simple data questions (QA item 15): answered from the database, with or without an AI key.
  m = /^(?:how many|number of|count(?: of)?|total(?: number of)?)\s+(?:active\s+)?(clients?|customers?|tasks?|team members?|members?|people|staff|users?|phases?)\b/i.exec(t);
  if (m) return { name: 'get_counts', args: { what: countKind(m[1] ?? '') } };
  m = /^(?:how is|how's|status of|progress (?:of|for)|summary (?:of|for)|show me)\s+(.+?)(?:\s+doing)?\.?$/i.exec(text);
  if (m && !/\b(overdue|broken|risk|reports?)\b/i.test(m[1] ?? '')) return { name: 'get_client_summary', args: { client: m[1] } };

  if (/\boverdue\b|\blate\b|\bbehind\b/.test(t)) return { name: 'get_overdue', args: {} };
  if (/\bbroken\b|not loading|\b404\b|dead links?/.test(t)) return { name: 'get_broken_links', args: {} };
  if (/\brisk\b|\bat-risk\b/.test(t)) return { name: 'get_at_risk_clients', args: {} };
  if (/\breports?\b/.test(t) && /\b(no|missing|not uploaded|without)\b/.test(t)) return { name: 'get_missing_reports', args: {} };
  if (STATUS.test(t) && /^(mark|set)\b/.test(t)) return null;
  return null;
}

/** Hiring questions. Pilot only reads and drafts here: no sending, moving or offers. */
function parseHiringIntent(text: string): ToolCall | null {
  let m = /^(?:show|what(?:['’]?s| is)?|give me)?\s*(?:the )?(?:hiring )?pipeline(?: (?:for|of))?\s*(.*)$/i.exec(text);
  if (m && /pipeline/i.test(text) && /hiring|candidate|opening|for\s/i.test(text)) return { name: 'hiring_pipeline', args: { opening: (m[1] ?? '').trim() || undefined } };
  m = /^(?:find|look ?up|search for)\s+(?:the )?candidate\s+(.+)$/i.exec(text) ?? /^who is candidate\s+(.+)$/i.exec(text);
  if (m) return { name: 'candidate_lookup', args: { query: m[1] } };
  if (/^(?:what(?:['’]?s| is| are)?\s+)?(?:my |the )?interviews?(?: scheduled)? today$/i.test(text) || /^who(?: do i| am i)? interview(?:ing)? today$/i.test(text)) return { name: 'interviews_today', args: {} };
  if (/^(?:which|what|show|list)?\s*(?:are )?(?:my )?(?:pending|waiting|outstanding|overdue) scorecards?$/i.test(text) || /^scorecards? (?:i owe|waiting|pending)$/i.test(text)) return { name: 'pending_scorecards', args: {} };
  m = /^(?:show |what is |what's )?(?:the )?hiring funnel(?: (?:for|of))?\s*(.*)$/i.exec(text);
  if (m) return { name: 'hiring_funnel', args: { opening: (m[1] ?? '').trim() || undefined } };
  m = /^draft (?:an? )?(.+?) email (?:to|for)\s+(.+)$/i.exec(text);
  if (m) return { name: 'draft_email', args: { template: m[1], candidates: m[2] } };
  m = /^summari[sz]e candidate\s+(.+)$/i.exec(text);
  if (m) return { name: 'summarise_candidate', args: { candidate: m[1] } };
  return null;
}

const TODAY_RE =
  /\btoday['’]?s?\b.*\btasks?\b|\btasks?\b.*\b(?:today|due today)\b|\bwhat(?:['’]?s| is| are)? (?:on )?(?:my|\w+['’]?s) (?:plate|list)\b|\bmy tasks\b|\bwhat (?:do|should) i (?:have|do|work on)\b/i;
const NOT_NAMES = /^(?:today|the|my|our|all|any|some|what|whats|there|that|this)$/i;

/** "what are today's tasks", "my tasks today", "Ameen's tasks today": the member, "me" or "everyone"; null when it is another question. */
function parseTodaysTasks(text: string): string | null {
  if (/^how many\b/i.test(text) || !TODAY_RE.test(text)) return null;
  if (/\b(?:everyone|everybody|the team|whole team|all members)\b/i.test(text)) return 'everyone';
  if (/\b(?:my|me|i)\b/i.test(text)) return 'me';
  const s = text.replace(/^(?:please )?(?:what(?:['’]?s| is| are)?|show me|show|list|give me|tell me)\s+/i, '').replace(/^the\s+/i, '');
  const poss = /^([a-z][\w.]*(?: [\w.]+)?)['’]s\s+(?:today(?:['’]s)?\s+)?tasks?\b/i.exec(s) ?? /^([a-z][\w.]*)\s+todays?\s+tasks?\b/i.exec(s);
  if (poss && !NOT_NAMES.test(poss[1] ?? '')) return poss[1] ?? 'me';
  const forWho = /\btasks?\s+(?:for|of)\s+([a-z][\w.]*)/i.exec(s);
  if (forWho && !NOT_NAMES.test(forWho[1] ?? '')) return forWho[1] ?? 'me';
  return 'me';
}

function countKind(s: string): string {
  const v = s.toLowerCase();
  if (/^(clients?|customers?)$/.test(v)) return 'clients';
  if (/^tasks?$/.test(v)) return 'tasks';
  if (/^phases?$/.test(v)) return 'phases';
  return 'team';
}

function normStatus(s: string): string {
  const v = s.toLowerCase();
  if (v === 'done') return 'Done';
  if (v === 'due') return 'Due';
  if (v === 'na' || v === 'n/a') return 'NA';
  return 'clear';
}

/** Tool list for the model (OpenAI function format). It only proposes; the server decides. */
export const PILOT_TOOLS = [
  tool('get_counts', 'How many active clients, tasks, phases or team members Cadence has.', { what: 'clients, tasks, phases or team' }, ['what']),
  tool('get_client_summary', 'One client: Tracker cells Done, Due, NA, not marked and overdue, and who is assigned.', { client: 'Client name or code' }, [
    'client',
  ]),
  tool('list_clients_by_service', 'Active clients that have a given service: Website, Website SEO, Google SEO, Meta Ads, Google Ads, Review Consultation, Walk-in consultation or Influencer guidance consultation.', { service: 'Service name' }, ['service']),
  tool(
    'get_todays_tasks',
    "Today's tasks: what is due today, what is in progress and how many are overdue, for the signed-in user or a named team member (Admin only for others, or everyone). Use for: today's tasks, what is due today, what should I work on, someone's tasks today.",
    { member: 'Team member name, "me" (default) or "everyone"' },
  ),
  tool('get_overdue', 'Tracker tasks that are Due more than 7 days past their end date. Optional client name.', {
    client: 'Client name (optional)',
  }),
  tool('get_broken_links', 'Proof links that are really gone (HTTP 404 or 410). Links a site would not let Cadence check are reported separately as not verified.', {}),
  tool('get_at_risk_clients', 'Clients with overdue tasks or broken proof links, worst first.', {}),
  tool('get_missing_reports', 'Clients with no monthly report uploaded for last month.', {}),
  tool(
    'set_tracker_status',
    'Change one Tracker cell status. Give client and task names, or target as "CLIENT TASK".',
    { client: 'Client name', task: 'Task name', target: 'Client and task together', status: 'Done, Due, NA or clear' },
    ['status'],
  ),
  tool('assign_client', 'Assign a client to a team member.', { client: 'Client name', member: 'Team member name' }, ['client', 'member']),
  tool('unassign_client', 'Remove a client from a team member.', { client: 'Client name', member: 'Team member name' }, [
    'client',
    'member',
  ]),
  tool(
    'add_evidence_link',
    'Add a proof link to a task: a weekly task of a member ("me" for the signed-in user) or a Tracker cell.',
    { url: 'The link, starting with http', member: 'Whose task (optional, "me" for mine)', target: 'Client and or task name' },
    ['url', 'target'],
  ),
  tool(
    'add_member_task',
    'Add a task to a weekly table.',
    { title: 'Task name', member: 'Whose table ("me" for mine)', client: 'Client name (optional)', due: 'Deadline YYYY-MM-DD (optional)' },
    ['title'],
  ),
  tool('hiring_pipeline', 'Hiring: how many active candidates are in each stage, for one opening or all open openings you can see.', { opening: 'Opening title (optional)' }),
  tool('candidate_lookup', 'Hiring: find a candidate by name or email and show their openings and stages.', { query: 'Name or email' }, ['query']),
  tool('interviews_today', 'Hiring: interviews scheduled today that you can see.', {}),
  tool('pending_scorecards', 'Hiring: interviews you were on that still need your scorecard.', {}),
  tool('hiring_funnel', 'Hiring: stage counts and conversion for one opening.', { opening: 'Opening title', range: 'Days, default 90' }, ['opening']),
  tool('draft_email', 'Hiring: open the email composer pre-filled with a template and candidates. It never sends; the user reviews and sends.', { template: 'interview invite, rejection, assignment, offer or reschedule', candidates: 'Candidate names or emails, comma separated' }, ['template', 'candidates']),
  tool('summarise_candidate', 'Hiring: a plain factual summary of one candidate record. Never scores or ranks.', { candidate: 'Name or email' }, ['candidate']),
];

function tool(name: ToolName, description: string, props: Record<string, string>, required: string[] = []) {
  return {
    type: 'function' as const,
    function: {
      name,
      description,
      parameters: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: 'string', description: d }])),
        required,
      },
    },
  };
}

/** Free-text answers may not carry numbers that are not in the question (spec 7: never invent metrics). */
export function inventsNumbers(answer: string, question: string, alsoAllowed?: ReadonlySet<string>): boolean {
  const allowed = new Set([...(question.match(/\d+/g) ?? []), ...(alsoAllowed ?? [])]);
  return (answer.match(/\d+/g) ?? []).some((n) => !allowed.has(n));
}

/** What Pilot can answer without an AI key. Lists capabilities only: no example names or numbers. */
export const PILOT_HELP =
  'I can answer from Cadence data: how many clients, tasks, phases or team members there are, how one client is doing, what is due today for you or a team member, overdue tasks, broken proof links, clients at risk and missing reports. I can also make changes you are allowed to make, such as setting a Tracker status, assigning a client to a team member, adding a proof link or adding a task to a weekly table. For Hiring I can show a pipeline, find a candidate, list today\'s interviews and the scorecards you owe, show a funnel, summarise a candidate record and open an email draft for you to review. I never send hiring email, move candidates or make offers.';

export const PILOT_NOT_CONFIGURED =
  'Pilot AI is not configured, so I can only answer the questions I know. An Admin can add a Groq or Gemini key in Manage > Team.';

/** A key is saved but the provider failed (a retired model, a rejected key, a timeout). */
export const PILOT_COULD_NOT_REACH = 'Pilot AI could not reach the model just now. Try again in a moment, or ask an Admin to press Test beside the key in Manage > Team.';
