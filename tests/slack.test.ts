import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertCan, AuthorityError, type Actor } from '@/lib/auth/permissions';
import { SLACK_ALL_ON, slackAllowedFrom, slackSettingsFromRow } from '@/lib/ops/slack';

/** Round 12. Slack is never called for real: fetch is mocked and the webhook is a fake local URL. */

const state: { row: Record<string, unknown> | null; error: { code?: string; message: string } | null; admins: { work_email: string }[] } = { row: null, error: null, admins: [] };

vi.mock('@/lib/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/settings')>()),
  getSecret: vi.fn(async () => ({ value: 'http://127.0.0.1:9/fake-webhook', source: 'db' })),
  getResendFrom: vi.fn(async () => 'sender@example.com'),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      const result = () => {
        if (table === 'app_settings') return { data: state.error ? null : state.row, error: state.error };
        if (table === 'users_profile') return { data: state.admins, error: null };
        return { data: [], error: null };
      };
      for (const m of ['select', 'eq', 'order', 'limit', 'update', 'insert']) chain[m] = () => chain;
      chain.maybeSingle = async () => result();
      chain.single = async () => ({ data: { id: 'run-1' }, error: null });
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
      return chain;
    },
  }),
}));

import { postSlack, slackAllowed } from '@/lib/jobs/notify';

const fetchMock = vi.fn();
beforeEach(() => {
  state.row = null;
  state.error = null;
  state.admins = [];
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('which Slack messages are allowed', () => {
  it('both the master switch and the kind switch must be on', () => {
    expect(slackAllowedFrom(SLACK_ALL_ON, 'health')).toBe(true);
    expect(slackAllowedFrom({ ...SLACK_ALL_ON, enabled: false }, 'due_reminder')).toBe(false);
    expect(slackAllowedFrom({ ...SLACK_ALL_ON, carryOver: false }, 'carry_over')).toBe(false);
    expect(slackAllowedFrom({ ...SLACK_ALL_ON, carryOver: false }, 'health')).toBe(true);
    expect(slackAllowedFrom({ ...SLACK_ALL_ON, dueReminder: false }, 'due_reminder')).toBe(false);
  });

  it('a missing row, null values or missing columns count as on', () => {
    expect(slackSettingsFromRow(null)).toEqual(SLACK_ALL_ON);
    expect(slackSettingsFromRow({ id: 1 })).toEqual(SLACK_ALL_ON);
    expect(slackSettingsFromRow({ slack_enabled: null, slack_health_enabled: null })).toEqual(SLACK_ALL_ON);
    expect(slackSettingsFromRow({ slack_enabled: false }).enabled).toBe(false);
  });

  it('reads the row, and a read error leaves it on without throwing', async () => {
    state.row = { slack_enabled: false };
    expect(await slackAllowed('health')).toBe(false);
    state.row = null;
    expect(await slackAllowed('health')).toBe(true);
    state.error = { code: '42703', message: 'column does not exist' };
    expect(await slackAllowed('health')).toBe(true);
    state.error = { code: 'XX000', message: 'boom' };
    expect(await slackAllowed('carry_over')).toBe(true);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});

describe('postSlack', () => {
  it('posts when on', async () => {
    expect(await postSlack('due_reminder', 'hello')).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not call Slack when the master switch is off, and says disabled', async () => {
    state.row = { slack_enabled: false };
    expect(await postSlack('health', 'hello')).toBe('disabled');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith('[slack] skipped: Slack notifications are off (health)');
  });

  it('does not call Slack when only that kind is off, and still posts the others', async () => {
    state.row = { slack_carry_over_enabled: false };
    expect(await postSlack('carry_over', 'x')).toBe('disabled');
    expect(await postSlack('health', 'x')).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('the health job still emails the admins when Slack is off', async () => {
    state.row = { slack_enabled: false };
    state.admins = [{ work_email: 'admin@example.com' }];
    vi.stubEnv('RESEND_API_KEY', 'x');
    const { getSecret } = await import('@/lib/settings');
    vi.mocked(getSecret).mockImplementation(async (k: string) => ({ value: k === 'slack' ? 'http://127.0.0.1:9/fake-webhook' : 'fake-key', source: 'db' }) as never);
    const { runJob } = await import('@/lib/jobs/run');
    const res = await runJob('health_daily', new Date(), { force: true });
    expect(res.ok).toBe(true);
    expect(res.summary).toMatchObject({ slack: 'disabled', email: 'sent' });
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes('api.resend.com'))).toBe(true);
    expect(urls.some((u) => u.includes('fake-webhook'))).toBe(false);
  });
});

describe('who can change the switches', () => {
  const base = { isLead: false, canEditWeeklyLinks: false, isActive: true, assignedClientIds: new Set<string>() };
  it('an Admin can, a member and a Lead cannot', () => {
    expect(() => assertCan({ ...base, id: 'a', role: 'admin' } as Actor, 'settings.manageKeys')).not.toThrow();
    expect(() => assertCan({ ...base, id: 'm', role: 'member' } as Actor, 'settings.manageKeys')).toThrow(AuthorityError);
    expect(() => assertCan({ ...base, id: 'l', role: 'member', isLead: true } as Actor, 'settings.manageKeys')).toThrow(AuthorityError);
  });
});
