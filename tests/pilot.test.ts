import { describe, expect, it } from 'vitest';
import { inventsNumbers, parseIntent, PILOT_TOOLS, TOOL_NAMES } from '@/lib/pilot/intent';
import { resolveName, similarity, splitClientTask } from '@/lib/pilot/fuzzy';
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
