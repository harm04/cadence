import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fromZodError, humanIssue } from '@/lib/actions/result';
import { dbError } from '@/lib/actions/shared';
import { can, type Actor } from '@/lib/auth/permissions';
import { previewKind } from '@/components/chat/AttachmentPreview';
import { groupNameHint } from '@/lib/chat/model';
import { APPROVALS_NOTE, leadStepNote } from '@/lib/today/approvalNote';
import { groupByWeek } from '@/lib/weekly/model';
import { copyText } from '@/lib/clipboard';
import { LAST_CLIENT_COOKIE, pickClient, rememberClient } from '@/lib/lastClient';
import { plural } from '@/lib/format';
import { SerialQueue } from '@/lib/hooks/serialQueue';
import { sameName, splitOwners, LIMITS } from '@/lib/manage/types';
import { defaultWhen, parseWhen, whenMatches, whenOptions } from '@/lib/manage/when';
import { DetailCache } from '@/lib/tracker/fetchDetail';
import { allCount, filtersFromQuery } from '@/lib/tracker/model';
import type { EntryDetail } from '@/lib/tracker/schema';

/** Unit tests for QA round 1. The item number is in each describe. */

describe('items 1 and 10: database errors read as sentences', () => {
  it('hides raw permission and constraint text', () => {
    const perm = dbError({ code: '42501', message: 'permission denied for function admin_set_password_display' });
    expect(perm).toEqual({ ok: false, error: 'You do not have permission to make that change.' });
    const check = dbError({ code: '23514', message: 'new row for relation "x" violates check constraint "y"' });
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.error).not.toMatch(/violates|constraint/);
  });
  it('keeps our own business messages and names duplicates plainly', () => {
    expect(dbError({ code: 'P0001', message: 'Admin approval needs Lead approval first. Ask a Lead or Admin to approve it.' })).toEqual({
      ok: false,
      error: 'Admin approval needs Lead approval first. Ask a Lead or Admin to approve it.',
    });
    expect(dbError({ code: '42501', message: 'Only an Admin can see passwords.' })).toEqual({ ok: false, error: 'Only an Admin can see passwords.' });
    expect(dbError({ code: '23505', message: 'duplicate key value violates unique constraint' })).toEqual({ ok: false, error: 'That already exists.' });
    expect(dbError({ code: '22001', message: 'value too long' })).toEqual({ ok: false, error: 'That text is too long.' });
  });
  it('approval errors name roles, not people', () => {
    const schema = readFileSync(join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8');
    expect(schema).toContain('Ask a Lead or Admin to approve it.');
    // Every "Ask ..." in a database message names a role.
    for (const m of schema.matchAll(/'[^']*\bAsk ([A-Z][a-z]+)[^']*'/g)) expect(['a', 'an', 'the']).toContain(m[1]!.toLowerCase());
  });
});

describe('item 10: zod messages are human', () => {
  it('turns a too-long string into a sentence with the limit', () => {
    const r = z.object({ name: z.string().max(LIMITS.clientName) }).safeParse({ name: 'x'.repeat(121) });
    expect(r.success).toBe(false);
    if (!r.success) {
      const res = fromZodError(r.error);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toBe('Use 120 characters or fewer.');
        expect(res.error).not.toMatch(/Too big|expected/);
      }
    }
  });
  it('passes custom messages through and points at several fields', () => {
    const schema = z.object({ a: z.string().min(1, 'Name the client.'), b: z.string().email() });
    const r = schema.safeParse({ a: '', b: 'nope' });
    if (r.success) throw new Error('should fail');
    const res = fromZodError(r.error);
    if (res.ok) throw new Error('should fail');
    expect(res.error).toBe('Please fix the highlighted fields.');
    expect(res.fieldErrors).toEqual({ a: 'Name the client.', b: 'Enter a valid email address.' });
    expect(humanIssue(r.error.issues[1]!)).toBe('Enter a valid email address.');
  });
});

describe('item 9: When labels follow the day window', () => {
  it('offers labels that match the offsets', () => {
    expect(whenOptions(0, 0)).toEqual(['Day 1', 'By Day 1']);
    expect(whenOptions(2, 2)).toEqual(['Day 3']);
    expect(whenOptions(30, 39)).toEqual(['Days 31-40']);
    expect(whenOptions(0, 9)).toEqual(['Days 1-10', 'By Day 10']);
    expect(defaultWhen(4, 6)).toBe('Days 5-7');
  });
  it('accepts the legacy "after onboarding" suffix and rejects a mismatch', () => {
    expect(whenMatches('Day 3 after onboarding', 2, 2)).toBe(true);
    expect(whenMatches('Days 31-40', 30, 39)).toBe(true);
    expect(whenMatches('Day 5', 2, 2)).toBe(false);
  });
  it('parses only the three forms and never a negative or reversed window', () => {
    expect(parseWhen('Day 5')).toEqual({ start: 4, end: 4 });
    expect(parseWhen('By Day 10')).toEqual({ start: 0, end: 9 });
    expect(parseWhen('Days 31-40 after onboarding')).toEqual({ start: 30, end: 39 });
    expect(parseWhen('Days 40-31')).toBeNull();
    expect(parseWhen('Day 0')).toBeNull();
    expect(parseWhen('soon')).toBeNull();
  });
  it('reads owner labels as team short names', () => {
    expect(splitOwners('Member 1 / Member 2')).toEqual(['Member 1', 'Member 2']);
    expect(splitOwners('Admin,Member 3 & Member 4')).toEqual(['Admin', 'Member 3', 'Member 4']);
  });
});

describe('item 11: duplicate client names ignore case and spaces', () => {
  it('matches like the database index', () => {
    expect(sameName('Demo Client 1', '  demo client 1 ')).toBe(true);
    expect(sameName('Demo Client 1', 'Demo Client 10')).toBe(false);
  });
});

describe('item 23: plurals', () => {
  it('uses the singular for one', () => {
    expect(plural(1, 'project')).toBe('1 project');
    expect(plural(0, 'project')).toBe('0 projects');
    expect(plural(3, 'member')).toBe('3 members');
    expect(plural(2, 'reply', 'replies')).toBe('2 replies');
  });
});

describe('item 5: per-field save queue', () => {
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  it('runs one save at a time per key and reports only the newest', async () => {
    const q = new SerialQueue();
    const first = deferred<{ ok: true; data: string }>();
    const calls: string[] = [];
    const a = q.run('member:1:isAdmin', () => {
      calls.push('on');
      return first.promise;
    });
    const b = q.run('member:1:isAdmin', async () => {
      calls.push('off-1');
      return { ok: true as const, data: 'off-1' };
    });
    const c = q.run('member:1:isAdmin', async () => {
      calls.push('off-2');
      return { ok: true as const, data: 'off-2' };
    });
    expect(q.isPending('member:1')).toBe(true);
    first.resolve({ ok: true, data: 'on' });
    expect(await a).toEqual({ kind: 'superseded' });
    expect(await b).toEqual({ kind: 'superseded' });
    expect(await c).toEqual({ kind: 'ok', data: 'off-2' });
    // The middle save never ran: it was replaced while waiting.
    expect(calls).toEqual(['on', 'off-2']);
    expect(q.isPending('member:1')).toBe(false);
  });

  it('keeps different keys independent and turns a thrown error into a message', async () => {
    const q = new SerialQueue();
    const [x, y] = await Promise.all([
      q.run('a', async () => ({ ok: true as const, data: 1 })),
      q.run('b', async () => {
        throw new Error('network');
      }),
    ]);
    expect(x).toEqual({ kind: 'ok', data: 1 });
    expect(y.kind).toBe('error');
  });
});

describe('items 4 and 8: drawer cache never stores an answer older than a change', () => {
  const detail = (status: 'Due' | null) =>
    ({ client: { id: 'c' }, task: { id: 't' }, entry: { status }, links: [], activity: [] }) as unknown as EntryDetail;

  it('drops a fetch that started before the cell changed', async () => {
    const cache = new DetailCache();
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((r) => (answer = r)));
    const loading = cache.load('c', 't');
    cache.drop('c', 't');
    answer(new Response(JSON.stringify(detail('Due')), { status: 200 }));
    const res = await loading;
    expect(res.ok).toBe(true);
    expect(cache.get('c', 't')).toBeNull();
    cache.put(detail(null));
    expect(cache.get('c', 't')?.entry.status).toBeNull();
    vi.unstubAllGlobals();
  });

  it('turns an error response into its message', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'Session expired, sign in again.' }), { status: 401 }));
    const res = await new DetailCache().load('c', 't');
    expect(res).toEqual({ ok: false, error: 'Session expired, sign in again.' });
    vi.unstubAllGlobals();
  });
});

describe('item 24: Tracker counts and URL filters', () => {
  it('All is the sum of the status chips', () => {
    expect(allCount({ Done: 3, Due: 4, NA: 1, Empty: 2, Overdue: 5 })).toBe(10);
  });
  it('reads filters from the URL and ignores junk', () => {
    const grid = { clients: [{ id: 'id-1', code: 'PXL-001' }] };
    expect(filtersFromQuery({ status: 'Due', months: '1', phase: '2', in: 'PXL-001', window: 'any' }, grid)).toEqual({
      status: 'Due',
      monthChecks: true,
      phaseSeq: 2,
      clientId: 'id-1',
      window: 'any',
    });
    expect(filtersFromQuery({ filter: 'overdue' }, grid)).toEqual({ status: 'Overdue', window: 'any' });
    expect(filtersFromQuery({ status: 'Bogus', phase: 'x', owner: 'not-a-uuid', in: 'PXL-999' }, grid)).toEqual({});
  });
});

describe('item 34: copying a password', () => {
  it('reports nothing to copy when there is no saved password', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() } });
    expect(await copyText(Promise.resolve(null))).toBe('empty');
    vi.unstubAllGlobals();
  });
  it('writes the text when the clipboard allows it, and says blocked when it does not', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('Secret-123')).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('Secret-123');
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    });
    expect(await copyText('Secret-123')).toBe('blocked');
    vi.unstubAllGlobals();
  });
});

describe('item 16: open on the client you came from', () => {
  const list = [{ code: 'PXL-001' }, { code: 'PXL-002' }, { code: 'PXL-003' }];
  it('takes the first code that names a listed client, else the first client', () => {
    expect(pickClient(list, null, 'PXL-003')).toEqual({ code: 'PXL-003' });
    expect(pickClient(list, 'PXL-002', 'PXL-003')).toEqual({ code: 'PXL-002' });
    expect(pickClient(list, 'PXL-999', undefined)).toEqual({ code: 'PXL-001' });
    expect(pickClient([], 'PXL-001')).toBeNull();
  });
  it('stores only a safe client code in the cookie', () => {
    const jar: string[] = [];
    vi.stubGlobal('document', {
      set cookie(v: string) {
        jar.push(v);
      },
    });
    rememberClient('PXL-002');
    rememberClient('bad; code=1');
    rememberClient(null);
    expect(jar).toHaveLength(1);
    expect(jar[0]).toMatch(new RegExp(`^${LAST_CLIENT_COOKIE}=PXL-002; path=/;`));
    vi.unstubAllGlobals();
  });
});

describe('item 18: the group name says what it becomes', () => {
  it('previews the channel name and explains a change', () => {
    const h = groupNameHint('QA bad name!!');
    expect(h.slug).toBe('qa-bad-name');
    expect(h.note).toMatch(/^Shows as #qa-bad-name\. Capitals become lower case/);
    expect(h.error).toBeNull();
    expect(groupNameHint('ops').note).toBe('Shows as #ops');
  });
  it('flags a clash with an existing channel and a name that is too short', () => {
    expect(groupNameHint('SEO Team', ['seo-team']).error).toBe('There is already a #seo-team channel. Pick another name.');
    expect(groupNameHint('!').error).toMatch(/between 2 and 40/);
    expect(groupNameHint('   ').error).toBeNull();
  });
});

describe('item 32: attachments open in the right preview', () => {
  it('images in a lightbox, PDFs in a viewer, the rest as a file card', () => {
    expect(previewKind({ type: 'image/png', name: 'a.png', image: true })).toBe('image');
    expect(previewKind({ type: 'application/pdf', name: 'r.pdf', image: false })).toBe('pdf');
    expect(previewKind({ type: 'application/octet-stream', name: 'R.PDF', image: false })).toBe('pdf');
    expect(previewKind({ type: 'text/csv', name: 'x.csv', image: false })).toBe('file');
  });
});

describe('item 33: who may delete a report', () => {
  const base = { id: 'u', isActive: true, canEditWeeklyLinks: false, assignedClientIds: new Set<string>() };
  it('Admins and Leads may, other members may not', () => {
    expect(can({ ...base, role: 'admin', isLead: false } as Actor, 'reports.delete')).toBe(true);
    expect(can({ ...base, role: 'member', isLead: true } as Actor, 'reports.delete')).toBe(true);
    expect(can({ ...base, role: 'member', isLead: false } as Actor, 'reports.delete')).toBe(false);
    expect(can({ ...base, role: 'member', isLead: true, isActive: false } as Actor, 'reports.delete')).toBe(false);
  });
});

describe('items 17, 23 and 25: copy and feedback', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  it('no "v1.01" in what the Weekly pages show', () => {
    expect(read('components/weekly/WeeklyView.tsx')).not.toMatch(/['`][^'`\n]*v1\.01/);
    expect(read('lib/nav.ts')).not.toMatch(/['`][^'`\n]*v1\.01/);
  });
  it('Weekly links shows a busy label while adding and a toast on every edit', () => {
    const src = read('components/weeklyLinks/WeeklyLinksView.tsx');
    expect(src).toContain('Adding this week');
    expect(src).toContain("'Client type saved'");
    expect(src).toContain("'Task saved'");
  });
  it('the blocker form clears its error when you type or reopen it', () => {
    const src = read('components/today/BlockersCard.tsx');
    expect(src.match(/setError\(null\)/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });
});

describe('QA round 2', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  const row = (due: string) => ({ kind: 'entry', due }) as never;

  it('item 2: rows pulled in from the neighbouring month land in the first or last week', () => {
    const rows = [row('2026-11-30'), row('2026-12-01'), row('2026-12-09'), row('2026-12-31'), row('2027-01-03')];
    const g = groupByWeek(rows, '2026-12-01');
    expect(g[1].map((r) => r.due)).toEqual(['2026-11-30', '2026-12-01']);
    expect(g[2].map((r) => r.due)).toEqual(['2026-12-09']);
    expect(g[4].map((r) => r.due)).toEqual(['2026-12-31', '2027-01-03']);
    // Without a month nothing changes.
    expect(groupByWeek([row('2026-11-30')])[4]).toHaveLength(1);
  });

  it('item 2: the SQL reads the current week as well as the month', () => {
    const sqlText = read('supabase/migrations/002_qa_round2.sql');
    expect(sqlText).toContain('v_rf := least(v_rf, v_ws)');
    expect(read('supabase/schema.sql')).toContain('v_rt := greatest(v_rt, v_we)');
  });

  it('item 3: the approvals list names the Lead step', () => {
    expect(leadStepNote({ lead: 'Approved', skipsLead: false })).toBe('Lead approved');
    expect(leadStepNote({ lead: null, skipsLead: true })).toBe('No Lead step (Admin task)');
    expect(leadStepNote({ lead: null, skipsLead: false })).toBe('Lead step pending');
    expect(APPROVALS_NOTE).not.toMatch(/Lead already approved/);
  });

  it('item 4: the chat header uses the plural helper', () => {
    expect(read('components/chat/ChatView.tsx')).toContain("plural(current.memberCount, 'member')");
    expect(plural(1, 'member')).toBe('1 member');
  });

  it('item 1: the Sign out tooltip opens to the left and the sidebar never scrolls sideways', () => {
    expect(read('components/shell/Sidebar.tsx')).toContain('tooltipSide="left"');
    expect(read('app/globals.css')).toMatch(/\.side \{[^}]*overflow-x: hidden/);
  });

  it('item 6: the cell error is a floating note, not part of the row', () => {
    expect(read('app/globals.css')).toMatch(/\.cell-err \{\s*position: fixed/);
    expect(read('components/manage/ManageView.tsx')).toContain('createPortal(');
  });

  it('item 7: the activity log folds repeat changes of one field', () => {
    expect(read('supabase/migrations/002_qa_round2.sql')).toContain("v_action in ('client_visible_changed', 'status_changed')");
  });

  it('item 8: the weekly person page loads one table, not one per tab', () => {
    const page = read('app/(app)/weekly/[tab]/page.tsx');
    expect(page.match(/rpc\('weekly_table'/g)).toHaveLength(1);
    expect(read('lib/actions/weekly.ts')).toContain('export async function loadWeeklyCounts');
  });
});

describe('QA round 4', () => {
  it('model ids come from the environment when set, otherwise the current defaults', async () => {
    const { modelsFor } = await import('@/lib/pilot/llm');
    delete process.env.GROQ_MODEL;
    delete process.env.GEMINI_MODEL;
    expect(modelsFor('groq').length).toBeGreaterThan(0);
    expect(modelsFor('gemini')[0]).not.toBe('gemini-2.0-flash');
    process.env.GROQ_MODEL = 'my-model';
    expect(modelsFor('groq')).toEqual(['my-model']);
    delete process.env.GROQ_MODEL;
  });

  it('"not configured" only when no key resolves; a failing provider says could not reach', async () => {
    const { LlmUnavailableError } = await import('@/lib/pilot/llm');
    expect(new LlmUnavailableError('x', false).configured).toBe(false);
    expect(new LlmUnavailableError('x', true).configured).toBe(true);
    const route = readFileSync(join(process.cwd(), 'app/api/pilot/route.ts'), 'utf8');
    expect(route).toContain('!err.configured');
    expect(route).toContain('PILOT_COULD_NOT_REACH');
  });

  it('the Test button shows its result beside the key', () => {
    const src = readFileSync(join(process.cwd(), 'components/manage/IntegrationCards.tsx'), 'utf8');
    expect(src).toContain('test-result-');
  });

  it('dialog titles and toasts wrap long unbroken text and Undo never shrinks away', () => {
    const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
    expect(css).toMatch(/\.modal-t\s*{[^}]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.toast > span\s*{[^}]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.toast > button\s*{[^}]*flex:\s*none/);
  });

  it('a click on the scrim keeps focus on the trigger', () => {
    const src = readFileSync(join(process.cwd(), 'components/ui/Modal.tsx'), 'utf8');
    expect(src).toContain('e.preventDefault()');
  });
});

describe('QA round 5', () => {
  const list = [
    { id: 'QA Client A', code: 'PXL-001' },
    { id: 'QA Client B', code: 'PXL-002' },
    { id: 'QA Client C', code: 'PXL-003' },
  ].map((c) => ({ name: c.id, code: c.code, archived: false }));
  const withArchived = [...list, { name: 'QA2 Client', code: 'PXL-004', archived: true }];

  it('an exact name or code wins, even when archived, and look-alikes are never listed', async () => {
    const { resolveClient } = await import('@/lib/pilot/fuzzy');
    const r = resolveClient('QA2 Client', withArchived);
    expect(r.kind).toBe('one');
    if (r.kind === 'one') expect(r.item.archived).toBe(true);
    const byCode = resolveClient('pxl 004', withArchived);
    expect(byCode.kind === 'one' && byCode.item.name).toBe('QA2 Client');
    // Unknown name that only loosely resembles three clients: none, not a list of three.
    expect(resolveClient('QA2 Clent', list).kind).toBe('none');
    expect(resolveClient('QA Client A', withArchived).kind).toBe('one');
  });

  it('a genuine partial match still offers a list', async () => {
    const { resolveClient } = await import('@/lib/pilot/fuzzy');
    const r = resolveClient('Client', [
      { name: 'Client Alpha', code: 'P1' },
      { name: 'Client Beta', code: 'P2' },
    ]);
    expect(r.kind).toBe('many');
  });

  it('the Gemini default is gemini-3.8-flash and the retired ids are gone', async () => {
    const { modelsFor } = await import('@/lib/pilot/llm');
    delete process.env.GEMINI_MODEL;
    expect(modelsFor('gemini')).toEqual(['gemini-3.8-flash']);
  });

  it('picks the newest flash model from a models list', async () => {
    const { pickNewestModel } = await import('@/lib/pilot/llm');
    const ids = ['models/gemini-2.0-flash', 'models/gemini-3.8-flash', 'models/gemini-3.10-flash', 'models/gemini-3.9-flash-lite', 'models/gemini-3.8-pro', 'models/embedding-001'].map((id) => ({ id }));
    expect(pickNewestModel('gemini', ids)).toBe('gemini-3.10-flash');
    expect(pickNewestModel('gemini', [{ id: 'models/embedding-001' }])).toBeNull();
    expect(pickNewestModel('groq', [{ id: 'whisper-large-v3', created: 9 }, { id: 'a', created: 1 }, { id: 'b', created: 5 }])).toBe('b');
  });

  it('on a 404 it asks the models list once, uses the newest model and says which one', async () => {
    const { runProvider, modelsFor } = await import('@/lib/pilot/llm');
    delete process.env.GEMINI_MODEL;
    const calls: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(String(url));
      if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'models/gemini-9.1-flash' }] }), { status: 200 });
      const model = JSON.parse(String(init?.body)).model as string;
      return model === 'gemini-9.1-flash'
        ? new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }), { status: 200 })
        : new Response(JSON.stringify({ error: { message: 'gone' } }), { status: 404 });
    }) as typeof fetch;
    try {
      const r = await runProvider('gemini', 'k', { messages: [] });
      expect(r.message?.content).toBe('ok');
      expect(r.model).toBe('gemini-9.1-flash');
      expect(r.discovered).toBe(true);
      expect(calls.filter((c) => c.endsWith('/models')).length).toBe(1);
      expect(modelsFor('gemini')[0]).toBe('gemini-9.1-flash');
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe('QA round 5: portal link and Pilot guide', () => {
  it('builds the portal link with the email prefilled only when known', async () => {
    const { portalLink, prefillEmail } = await import('@/lib/portal/link');
    expect(portalLink('https://app.example.com/', '')).toBe('https://app.example.com/p');
    expect(portalLink('https://app.example.com', 'a+b@client.com')).toBe('https://app.example.com/p?email=a%2Bb%40client.com');
    expect(prefillEmail('not an email')).toBe('');
    expect(prefillEmail('a@b.co')).toBe('a@b.co');
  });

  it('the gate shows the prefilled email, escaped', async () => {
    const { renderGate } = await import('@/lib/portal/render');
    expect(renderGate({ preview: null, email: 'a@b.co' })).toContain('value="a@b.co"');
    expect(renderGate({ preview: null })).not.toContain('value="a@');
  });

  it('the Pilot guide mentions every top-level route, the portal link and the not-sure reply', async () => {
    const { HELP_GUIDE, NOT_IN_GUIDE, GUIDE_RULES } = await import('@/lib/pilot/guide');
    const { NAV } = await import('@/lib/nav');
    for (const s of NAV) for (const i of s.items) expect(HELP_GUIDE, i.href).toContain(i.href);
    for (const r of ['/p', '/settings', 'Copy portal link', 'Manage', 'Admin', 'Lead']) expect(HELP_GUIDE).toContain(r);
    expect(GUIDE_RULES).toContain(NOT_IN_GUIDE);
    expect(NOT_IN_GUIDE).toBe("I'm not sure; that isn't something I can see in Cadence.");
  });

  it('the Manage clients table has the copy button, disabled without an email', () => {
    const src = readFileSync(join(process.cwd(), 'components/manage/ManageView.tsx'), 'utf8');
    expect(src).toContain('Copy portal link');
    expect(src).toContain('Add a portal email to enable');
    expect(src).not.toContain('Copy portal link\n                              </button>');
    expect(src).toContain('Portal link copied');
  });
});

describe('QA round 6', () => {
  it('how-to and onboarding questions go to the guide, data questions do not', async () => {
    const { isOnboardingQuestion, WALKTHROUGH } = await import('@/lib/pilot/guide');
    for (const q of ['how to use cadence', 'How do I use this?', 'help', 'what can I do here', 'Getting started', 'how do i use cadence?', 'walk me through it']) {
      expect(isOnboardingQuestion(q), q).toBe(true);
    }
    for (const q of ['how many clients are there', 'which tasks are overdue', 'What is due this week for Acme?', 'mark Acme Image Submission done']) {
      expect(isOnboardingQuestion(q), q).toBe(false);
    }
    for (const s of ['Today', 'Tracker', 'Weekly tables', 'Weekly links', 'Team chat', 'Client 360', 'Client reports', 'Client portal', 'Rules & blockers', 'Ops & playbook', 'Manage']) {
      expect(WALKTHROUGH).toContain(s);
    }
    expect(WALKTHROUGH).not.toMatch(/[\u2013\u2014]/);
  });

  describe('busy provider', () => {
    const ok = () => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }), { status: 200 });
    const busy = () => new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: 503 });
    const run = async (handler: (model: string, n: number) => Response) => {
      const { runProvider, retry, resetDiscoveredModels } = await import('@/lib/pilot/llm');
      resetDiscoveredModels();
      retry.delayMs = 0;
      delete process.env.GEMINI_MODEL;
      const seen: string[] = [];
      const orig = globalThis.fetch;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (String(url).endsWith('/models'))
          return new Response(JSON.stringify({ data: [{ id: 'models/gemini-3.8-flash' }, { id: 'models/gemini-3.7-flash' }, { id: 'models/gemini-3.6-flash' }] }), { status: 200 });
        const model = JSON.parse(String(init?.body)).model as string;
        seen.push(model);
        return handler(model, seen.filter((m) => m === model).length);
      }) as typeof fetch;
      try {
        return { r: await runProvider('gemini', 'k', { messages: [] }), seen };
      } finally {
        globalThis.fetch = orig;
      }
    };

    it('retries once on 503 and succeeds on the same model', async () => {
      const { r, seen } = await run((_m, n) => (n === 1 ? busy() : ok()));
      expect(r.message?.content).toBe('ok');
      expect(seen).toEqual(['gemini-3.8-flash', 'gemini-3.8-flash']);
      expect(r.model).toBe('gemini-3.8-flash');
    });

    it('after the retry fails it tries the next flash model from the list and reports it', async () => {
      const { r, seen } = await run((m) => (m === 'gemini-3.7-flash' ? ok() : busy()));
      expect(r.message?.content).toBe('ok');
      expect(r.model).toBe('gemini-3.7-flash');
      expect(r.tried).toEqual(['gemini-3.8-flash', 'gemini-3.7-flash']);
      expect(seen.filter((m) => m === 'gemini-3.8-flash').length).toBe(2);
    });

    it('when every model is busy it returns the last status and what it tried', async () => {
      const { r } = await run(() => busy());
      expect(r.message).toBeNull();
      expect(r.status).toBe(503);
      expect(r.tried).toEqual(['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash']);
    });

    it('a rejected key is not retried', async () => {
      const { r, seen } = await run(() => new Response('{}', { status: 401 }));
      expect(r.status).toBe(401);
      expect(seen).toEqual(['gemini-3.8-flash']);
    });
  });
});

describe('QA round 6: staff emails and the portal', () => {
  it('detects a staff email whatever its case or spacing', async () => {
    const { isStaffEmail, STAFF_PORTAL_EMAIL_ERROR } = await import('@/lib/portal/staffEmail');
    expect(isStaffEmail(' Lead@Agency.test ', ['lead@agency.test'])).toBe(true);
    expect(isStaffEmail('owner@client.test', ['lead@agency.test', ''])).toBe(false);
    expect(isStaffEmail('', [''])).toBe(false);
    expect(STAFF_PORTAL_EMAIL_ERROR).toBe("This email belongs to a team member. Use the client's own email.");
  });

  it('saving a staff portal email is refused, and requestPortalCode checks staff before writing an auth id', () => {
    const act = readFileSync(join(process.cwd(), 'lib/actions/manage.ts'), 'utf8');
    expect(act).toContain('STAFF_PORTAL_EMAIL_ERROR');
    const data = readFileSync(join(process.cwd(), 'lib/portal/data.ts'), 'utf8');
    const fn = data.slice(data.indexOf('export async function requestPortalCode'), data.indexOf('export async function verifyPortalCode'));
    const warn = fn.indexOf("console.warn('portal: staff email requested portal code'");
    const write = fn.indexOf(".update({ auth_user_id: authId })");
    expect(warn).toBeGreaterThan(0);
    expect(write).toBeGreaterThan(warn);
  });

  it('the Manage button is disabled for a staff email with that message as its tooltip', () => {
    const src = readFileSync(join(process.cwd(), 'components/manage/ManageView.tsx'), 'utf8');
    expect(src).toContain('staffMail ? STAFF_PORTAL_EMAIL_ERROR');
    expect(src).toContain('disabled={!c.portalEmail || staffMail}');
  });

  it('migration 003 keeps staff out of portal_client_id and clears stored staff ids', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/003_portal_staff_guard.sql'), 'utf8');
    expect(sql).toContain('not exists (select 1 from public.users_profile');
    expect(sql).toContain('set auth_user_id = null');
    expect(readFileSync(join(process.cwd(), 'supabase/schema.sql'), 'utf8')).toContain('not exists (select 1 from public.users_profile p where p.id = auth.uid())');
  });
});

describe('QA round 6b: portal redirect and 6-digit code', () => {
  it('accepts exactly 6 digits, with spaces or dashes from a paste', async () => {
    const { normalizePortalCode } = await import('@/lib/portal/link');
    expect(normalizePortalCode('123456')).toBe('123456');
    expect(normalizePortalCode(' 123 456 ')).toBe('123456');
    expect(normalizePortalCode('123-456')).toBe('123456');
    expect(normalizePortalCode('12345')).toBeNull();
    expect(normalizePortalCode('1234567')).toBeNull();
    expect(normalizePortalCode('12345678')).toBeNull();
    expect(normalizePortalCode('abcdef')).toBeNull();
    expect(normalizePortalCode(undefined)).toBeNull();
  });

  it('the gate cleans a pasted code to 6 digits and does not cut a spaced paste short', async () => {
    const { renderGate } = await import('@/lib/portal/render');
    const page = renderGate({ preview: null });
    expect(page).not.toContain('maxlength="6"');
    expect(page).toContain("$('inCode').oninput");
    expect(page).toContain('.slice(0,6)');
  });

  it('every redirect to the portal sign-in keeps the email prefill', () => {
    const mw = readFileSync(join(process.cwd(), 'middleware.ts'), 'utf8');
    expect(mw).toContain('signInUrl(false)');
    expect(mw).toContain('signInUrl(Boolean(expired))');
    expect(mw).not.toContain("redirectTo('/p/sign-in')");
  });
});

describe('QA round 7', () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

  it('When accepts Day N, By Day N and Days A-B with an optional "after onboarding"', async () => {
    const { parseWhen, WHEN_FORMS } = await import('@/lib/manage/when');
    expect(parseWhen('Day 5')).toEqual({ start: 4, end: 4 });
    expect(parseWhen('by day 10')).toEqual({ start: 0, end: 9 });
    expect(parseWhen('Days 31-40 after onboarding')).toEqual({ start: 30, end: 39 });
    expect(parseWhen('days  3-7')).toEqual({ start: 2, end: 6 });
    expect(parseWhen('soon')).toBeNull();
    expect(parseWhen('Days 9-3')).toBeNull();
    expect(WHEN_FORMS).toContain('Days 31-40');
    const view = read('components/manage/ManageView.tsx');
    expect(view).toContain('label={`When for ${t.code}`}');
    expect(view).toContain('rejectLocally(\'task\', t.id, field, `Use ${WHEN_FORMS}.`)');
  });

  it('the chime is louder, three notes, about a second, and limited so it cannot clip', async () => {
    const { CHIME_GAIN, CHIME_NOTES, CHIME_SECONDS } = await import('@/lib/chat/chime');
    expect(CHIME_NOTES.length).toBe(3);
    expect(CHIME_GAIN).toBeGreaterThanOrEqual(0.5);
    expect(CHIME_SECONDS).toBeGreaterThan(0.8);
    expect(CHIME_SECONDS).toBeLessThan(1.3);
    expect(read('lib/chat/chime.ts')).toContain('createDynamicsCompressor');
  });

  it('the notification banner asks once, on a click, and remembers; messages notify when the tab is visible too', () => {
    const b = read('components/shell/NotifyBanner.tsx');
    expect(b).toContain("Notification.permission !== 'default'");
    expect(b).toContain('requestPermission');
    expect(b).toContain('localStorage');
    expect(b).toContain('Turn on desktop notifications for new chat messages');
    expect(read('components/shell/AppShell.tsx')).toContain('<NotifyBanner />');
    const u = read('components/shell/UnreadBadge.tsx');
    expect(u).not.toContain("document.visibilityState !== 'visible') {");
  });

  it('the LIVE indicator is gone', () => {
    expect(() => read('components/shell/LiveIndicator.tsx')).toThrow();
    expect(read('components/shell/TopBar.tsx')).not.toContain('LiveIndicator');
    expect(read('app/globals.css')).not.toMatch(/\.live\b/);
    expect(read('app/globals.css')).not.toContain('cad-live');
  });

  it('Manage lists clients by client ID, newest first, with no manual reorder', () => {
    expect(read('app/(app)/manage/page.tsx')).toContain("order('client_code', { ascending: false })");
    const view = read('components/manage/ManageView.tsx');
    expect(view).toContain('setClients((cs) => [temp, ...cs])');
    expect(view).toContain('plain');
  });

  it('Data sheet and Drive folder links are set in Client 360 only, https only', async () => {
    const view = read('components/manage/ManageView.tsx');
    expect(view).not.toContain('Data sheet link of');
    expect(view).not.toContain('Drive folder link of');
    expect(view).not.toContain('UrlCell');
    expect(view).not.toContain('sheetUrl');
    expect(read('lib/manage/types.ts')).not.toContain('sheet_url');
    const c360 = read('components/clients/Client360View.tsx');
    expect(c360).toContain('LinkField');
    expect(c360).toContain("field=\"sheet_url\"");
    expect(read('lib/actions/manage.ts')).toContain('Use a full link that starts with https://');
  });

  it('removing an assignment offers Undo, and the AI test result sits on its own line', () => {
    expect(read('components/manage/ManageView.tsx')).toContain("label: 'Undo', onClick: () => void toggleAssign(userId, clientId, true)");
    expect(read('components/manage/IntegrationCards.tsx')).toContain("flexBasis: '100%'");
  });

  it('schema.sql carries the production hardening', () => {
    const schema = read('supabase/schema.sql');
    for (const f of ['enforce_member_task_rules', 'enforce_tracker_approvals', 'guard_chat_message_edit', 'guard_users_profile'])
      expect(schema).toContain(`revoke execute on function public.${f}() from public, anon, authenticated;`);
    expect(read('supabase/policies.sql')).toContain('using (auth_user_id = (select auth.uid()))');
  });

  it('the Pilot guide covers the round 7 changes', async () => {
    const { HELP_GUIDE } = await import('@/lib/pilot/guide');
    for (const t of ['By Day N', 'Days A-B', 'Data sheet', 'Drive folder', 'they are set in Client 360', 'newest client ID', 'Chat sound is on by default', 'Desktop notifications', 'no longer has a LIVE', 'key icon', 'Copy portal link icon']) {
      expect(HELP_GUIDE, t).toContain(t);
    }
    expect(HELP_GUIDE).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });
});

describe('QA round 7b', () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

  it('how-to answers may repeat numbers from the guide, other invented numbers are still blocked', async () => {
    const { guideNumbers, isHowToQuestion } = await import('@/lib/pilot/guide');
    const { inventsNumbers } = await import('@/lib/pilot/intent');
    const q1 = 'how do I change when a task happens';
    const a1 = 'Open Manage > Tasks and type Day 5, By Day 10 or Days 31-40 in the When column. Saving sets Start and End.';
    expect(isHowToQuestion(q1)).toBe(true);
    expect(inventsNumbers(a1, q1)).toBe(true); // the old guard blocked it
    expect(inventsNumbers(a1, q1, isHowToQuestion(q1) ? guideNumbers() : undefined)).toBe(false);

    const q2 = "where do I add a client's data sheet and drive folder link";
    const a2 = 'Open Client 360 for the client; Details and links has Set and Change for the Data sheet and Drive folder, as https:// links. New clients such as PXL-030 appear at the top of Manage > Clients.';
    expect(isHowToQuestion(q2)).toBe(true);
    expect(inventsNumbers(a2, q2, isHowToQuestion(q2) ? guideNumbers() : undefined)).toBe(false);

    // A made-up count is still refused, in a how-to question and in a data question.
    const bad = 'You have 47 clients. Add one in Manage > Clients.';
    expect(inventsNumbers(bad, 'how do I add a client', guideNumbers())).toBe(true);
    expect(isHowToQuestion('how many clients do we have')).toBe(false);
    expect(inventsNumbers('We have 12 clients.', 'how many clients do we have')).toBe(true);
    expect(read('app/api/pilot/route.ts')).toContain('allowedFromGuide');
  });

  it('the guide says the banner shows on every page and names the Sound toggle in Team chat', async () => {
    const { HELP_GUIDE } = await import('@/lib/pilot/guide');
    expect(HELP_GUIDE).toContain('on every page, a banner under the top bar');
    expect(HELP_GUIDE).toContain('Sound on/off button in the Team chat header');
  });

  it('a provider that does not answer in time is reported as timed out, without a retry', async () => {
    const { runProvider, retry, resetDiscoveredModels } = await import('@/lib/pilot/llm');
    resetDiscoveredModels();
    retry.delayMs = 0;
    delete process.env.GEMINI_MODEL;
    let calls = 0;
    const orig = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls += 1;
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    }) as typeof fetch;
    try {
      const r = await runProvider('gemini', 'k', { messages: [] }, { budgetMs: 15_000 });
      expect(r.timedOut).toBe(true);
      expect(r.message).toBeNull();
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = orig;
    }
    const llm = read('lib/pilot/llm.ts');
    expect(llm).toContain('CHAT_BUDGET_MS = 10_000');
    expect(llm).toContain('TEST_BUDGET_MS = 15_000');
    expect(llm).toContain('{ budgetMs: CHAT_BUDGET_MS }');
    expect(read('lib/actions/manage.ts')).toContain('did not answer within 15 seconds. It may be busy; try again or rely on');
  });

  it('the Test result line keeps its height and Undo toasts last 8 seconds in Manage and Client 360', () => {
    expect(read('components/manage/IntegrationCards.tsx')).toContain('minHeight: 16');
    expect(read('components/manage/ManageView.tsx')).toMatch(/removed from \$\{who\}`, \{ action: \{ label: 'Undo'[^}]*\}, duration: 8000/);
    expect(read('components/clients/Client360View.tsx')).toContain("label: 'Undo', onClick: () => void assign(userId, true) }, duration: 8000");
  });
});
