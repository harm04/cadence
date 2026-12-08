import { describe, expect, it } from 'vitest';
import { inventsNumbers, parseIntent, PILOT_TOOLS, TOOL_NAMES } from '@/lib/pilot/intent';
import { resolveName, similarity, splitClientTask } from '@/lib/pilot/fuzzy';
import { formatTasksToday } from '@/lib/pilot/tasksToday';
import { pilotDenial, AUTHORITY_DENIED } from '@/lib/auth/permissions';

describe('pilot intents (rule fallback)', () => {
  it('reads the page prompts', () => {
    expect(parseIntent('Which tasks are overdue?')?.name).toBe('get_overdue');
    expect(parseIntent('Any broken proof links?')?.name).toBe('get_broken_links');
    expect(parseIntent('Which clients are at risk?')?.name).toBe('get_at_risk_clients');
    expect(parseIntent('Which clients have no report uploaded?')?.name).toBe('get_missing_reports');
  });

  it('reads change requests', () => {
    expect(parseIntent('Mark Northshore Image Submission Done')).toEqual({
      name: 'set_tracker_status',
      args: { target: 'Northshore Image Submission', status: 'Done' },
    });
    expect(parseIntent('set northshore gbp posts as NA')?.args.status).toBe('NA');
    expect(parseIntent('Assign Harbor Lights to Member 5')).toEqual({ name: 'assign_client', args: { client: 'Harbor Lights', member: 'Member 5' } });
    expect(parseIntent('Unassign Harbor Lights from Member 5')?.name).toBe('unassign_client');
    expect(parseIntent("Add proof link https://example.com to Member 5's Maplewood task")).toEqual({
      name: 'add_evidence_link',
      args: { url: 'https://example.com', member: 'Member 5', target: 'Maplewood' },
    });
    expect(parseIntent('Add proof link https://example.com to my Maplewood task')?.args.member).toBe('me');
    expect(parseIntent('Add task Instagram Reel for Maplewood to my table')).toEqual({
      name: 'add_member_task',
      args: { title: 'Instagram Reel', client: 'Maplewood', member: 'me', due: undefined },
    });
    expect(parseIntent('hello there')).toBeNull();
  });

  it('offers exactly the spec tools', () => {
    expect(PILOT_TOOLS.map((t) => t.function.name)).toEqual([...TOOL_NAMES]);
  });

  it('flags invented numbers in free text', () => {
    expect(inventsNumbers('You have 12 overdue tasks', 'Which tasks are overdue?')).toBe(true);
    expect(inventsNumbers('Ask me about overdue tasks.', 'hi')).toBe(false);
    expect(inventsNumbers('Week 48 is busy', 'how is week 48')).toBe(false);
  });

  it('denies with the verbatim spec text', () => {
    expect(pilotDenial('Mark Northshore Image Submission Done')).toBe(
      `${AUTHORITY_DENIED}\nYou asked to Mark Northshore Image Submission Done. Nothing was changed.`,
    );
  });
});

describe('pilot name matching', () => {
  const clients = [
    { name: 'Northshore', code: 'PXL-024' },
    { name: 'Harborlights', code: 'PXL-025' },
    { name: 'Cedar Hill Kitchen', code: 'PXL-010' },
    { name: 'ACME Restaurant', code: 'PXL-026' },
  ];
  it('matches loose spellings', () => {
    const r = resolveName('HarborLights', clients, (c) => [c.name, c.code]);
    expect(r.kind === 'one' && r.item.code).toBe('PXL-025');
    const s = resolveName('cedar and kitchen', clients, (c) => [c.name]);
    expect(s.kind === 'one' && s.item.code).toBe('PXL-010');
    expect(resolveName('Nothing like it', clients, (c) => [c.name]).kind).toBe('none');
    expect(similarity('pxl-024', 'PXL-024')).toBe(1);
    const sj = resolveName('Acme', clients, (c) => [c.name]);
    expect(sj.kind === 'one' && sj.item.code).toBe('PXL-026');
  });

  it('splits client and task', () => {
    const tasks = ['Image Submission', 'GBP Posts', 'Article Submission'];
    const cs = (s: string) => Math.max(...clients.map((c) => similarity(s, c.name)));
    const ts = (s: string) => Math.max(...tasks.map((t) => similarity(s, t)));
    expect(splitClientTask('Northshore Image Submission', cs, ts)).toEqual({ client: 'Northshore', task: 'Image Submission' });
    expect(splitClientTask('Cedar Hill Kitchen GBP Posts', cs, ts)).toEqual({ client: 'Cedar Hill Kitchen', task: 'GBP Posts' });
  });
});

describe('QA items 15 and 26: data questions and the bubble label', () => {
  it('answers simple counts from the database without an AI key', () => {
    expect(parseIntent('How many clients do we have?')).toEqual({ name: 'get_counts', args: { what: 'clients' } });
    expect(parseIntent('how many active tasks')).toEqual({ name: 'get_counts', args: { what: 'tasks' } });
    expect(parseIntent('How many team members are there?')).toEqual({ name: 'get_counts', args: { what: 'team' } });
    expect(parseIntent('number of phases')).toEqual({ name: 'get_counts', args: { what: 'phases' } });
    expect(parseIntent('How many tasks are overdue?')?.name).toBe('get_overdue');
  });
  it('reads "how is X doing" as a client summary but not a risk question', () => {
    expect(parseIntent('How is Demo Client 1 doing?')).toEqual({ name: 'get_client_summary', args: { client: 'Demo Client 1' } });
    expect(parseIntent('status of PXL-001')).toEqual({ name: 'get_client_summary', args: { client: 'PXL-001' } });
    expect(parseIntent('show me broken links')?.name).toBe('get_broken_links');
  });
  it('help text lists capabilities without example names or numbers', async () => {
    const { PILOT_HELP, PILOT_NOT_CONFIGURED } = await import('@/lib/pilot/intent');
    expect(PILOT_HELP).not.toMatch(/\d|Northshore|Harbor|Maplewood/);
    expect(PILOT_NOT_CONFIGURED).toMatch(/Admin/);
    expect(TOOL_NAMES).toContain('get_counts');
    expect(PILOT_TOOLS.map((t) => t.function.name)).toContain('get_client_summary');
  });
  it('the user bubble does not reuse the sidebar ".me" class', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('components/shell/PilotDrawer.tsx', 'utf8');
    expect(src).not.toMatch(/'me' : 'bot'/);
    expect(readFileSync('app/globals.css', 'utf8')).not.toMatch(/\.ai-msg\.me\b/);
  });
});

describe('round 9: today\'s tasks', () => {
  it.each([
    ['what are today\'s tasks', 'me'],
    ['show me today\'s tasks', 'me'],
    ['my tasks today', 'me'],
    ['what is harsh todays tasks', 'harsh'],
    ['Ameen\'s tasks today', 'Ameen'],
    ['what tasks are due today', 'me'],
    ['what should I work on today', 'me'],
    ['everyone\'s tasks today', 'everyone'],
    ['Member 1\'s tasks today', 'Member 1'],
  ])('%s', (q, member) => {
    expect(parseIntent(q)).toEqual({ name: 'get_todays_tasks', args: { member } });
  });
  it('keeps the client summary and count rules', () => {
    expect(parseIntent('show me Maplewood')?.name).toBe('get_client_summary');
    expect(parseIntent('how many tasks are there')?.name).toBe('get_counts');
  });
  it('is a listed tool', () => {
    expect(TOOL_NAMES).toContain('get_todays_tasks');
    expect(PILOT_TOOLS.some((t) => t.function.name === 'get_todays_tasks')).toBe(true);
  });
});

describe('round 9: formatTasksToday', () => {
  const t = (n: number) => ({ clientCode: `PXL-00${n % 9}`, clientName: `Client ${n}`, taskCode: `TASK-0${n}`, title: `Task ${n}`, due: '2026-12-08' });
  const many = Array.from({ length: 11 }, (_, i) => t(i + 1));
  it('groups, caps at 8 and counts the rest', () => {
    const r = formatTasksToday({ dueToday: many, inProgress: many.slice(0, 2), dueTodayCount: 11, inProgressCount: 2, overdueCount: 3, own: [] }, 'Member A', '2026-12-08');
    expect(r.text).toContain('Tasks for Member A today');
    expect(r.text).toContain('Due today:');
    expect(r.text).toContain('and 3 more.');
    expect(r.text).toContain('In progress:');
    expect(r.text).toContain('Overdue: 3 (see Weekly)');
    expect(r.links).toHaveLength(3);
    expect(r.links[0]?.href).toBe('/tracker?client=PXL-001&task=TASK-01');
  });
  it('says nothing is due and shows the counts', () => {
    const r = formatTasksToday({ dueToday: [], inProgress: [], dueTodayCount: 0, inProgressCount: 12, overdueCount: 5, own: [] }, 'Member A', '2026-12-08');
    expect(r.text).toContain('Nothing is due today for Member A. 12 tasks are in progress and 5 are overdue.');
  });
  it('has no long dashes', () => {
    const r = formatTasksToday({ dueToday: many, inProgress: [], overdueCount: 0, own: [] }, 'Member A', '2026-12-08');
    expect(r.text).not.toMatch(/[\u2013\u2014]/);
  });
});
