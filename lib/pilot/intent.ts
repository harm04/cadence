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
  'get_overdue',
  'get_broken_links',
  'get_at_risk_clients',
  'get_missing_reports',
  'set_tracker_status',
  'assign_client',
  'unassign_client',
  'add_evidence_link',
  'add_member_task',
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
  tool('get_overdue', 'Tracker tasks that are Due more than 7 days past their end date. Optional client name.', {
    client: 'Client name (optional)',
  }),
  tool('get_broken_links', 'Proof links whose last check did not return HTTP 200.', {}),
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
  'I can answer from Cadence data: how many clients, tasks, phases or team members there are, how one client is doing, overdue tasks, broken proof links, clients at risk and missing reports. I can also make changes you are allowed to make, such as setting a Tracker status, assigning a client to a team member, adding a proof link or adding a task to a weekly table.';

export const PILOT_NOT_CONFIGURED =
  'Pilot AI is not configured, so I can only answer the questions I know. An Admin can add a Groq or Gemini key in Manage > Team.';

/** A key is saved but the provider failed (a retired model, a rejected key, a timeout). */
export const PILOT_COULD_NOT_REACH = 'Pilot AI could not reach the model just now. Try again in a moment, or ask an Admin to press Test beside the key in Manage > Team.';
