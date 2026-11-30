/**
 * Pilot tools (spec 7) and a rule-based reader for plain requests. The rule
 * reader is the fallback when no AI key is set or the AI is down, so the main
 * prompts on every page still work. Pure, so it is unit tested.
 */

export const TOOL_NAMES = [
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

  if (/\boverdue\b|\blate\b|\bbehind\b/.test(t)) return { name: 'get_overdue', args: {} };
  if (/\bbroken\b|not loading|\b404\b|dead links?/.test(t)) return { name: 'get_broken_links', args: {} };
  if (/\brisk\b|\bat-risk\b/.test(t)) return { name: 'get_at_risk_clients', args: {} };
  if (/\breports?\b/.test(t) && /\b(no|missing|not uploaded|without)\b/.test(t)) return { name: 'get_missing_reports', args: {} };
  if (STATUS.test(t) && /^(mark|set)\b/.test(t)) return null;
  return null;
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
export function inventsNumbers(answer: string, question: string): boolean {
  const allowed = new Set(question.match(/\d+/g) ?? []);
  return (answer.match(/\d+/g) ?? []).some((n) => !allowed.has(n));
}
