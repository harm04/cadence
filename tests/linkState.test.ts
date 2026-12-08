import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBroken, linkChip, linkState } from '@/lib/tracker/linkState';
import { describeActivity, httpLabel } from '@/lib/tracker/detail';

vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '93.184.216.34', family: 4 }] }));

describe('round 9: link state', () => {
  it('maps stored codes to states', () => {
    const codes = [null, 200, 204, 301, 403, 429, 502, 0, 999, 404, 410];
    expect(codes.map(linkState)).toEqual(['pending', 'ok', 'ok', 'ok', 'unverified', 'unverified', 'unverified', 'unverified', 'unverified', 'broken', 'broken']);
    expect(codes.filter(isBroken)).toEqual([404, 410]);
  });
  it('chip text never shows a bare red error code', () => {
    expect(linkChip(200).text).toBe('200');
    expect(linkChip(403).text).toBe('Not verified');
    expect(linkChip(403).hint).toMatch(/did not allow Cadence to check/);
    expect(linkChip(502).text).toBe('Not verified');
    expect(linkChip(404).text).toBe('Broken (404)');
    expect(linkChip(410).text).toBe('Broken (410)');
    expect(linkChip(null).text).toBe('Checking');
    expect(httpLabel(0)).toBe('Not verified');
  });
  it('the activity line says not verified or broken', () => {
    const a = (code: number) => describeActivity({ action: 'updated', entityType: 'evidence_links', after: { http_status: code } } as never);
    expect(a(403).value).toBe('not verified');
    expect(a(404).value).toBe('link is broken (404)');
    expect(a(200).value).toBe('HTTP 200');
  });
});

describe('round 9: checkLink', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('retries a bot-blocked HEAD with a one byte GET and returns what the site says', async () => {
    const calls: { method: string; range?: string; ua?: string }[] = [];
    vi.stubGlobal('fetch', async (_u: unknown, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      calls.push({ method: String(init.method), range: h.range, ua: h['user-agent'] });
      return init.method === 'HEAD' ? new Response(null, { status: 403 }) : new Response('x', { status: 206 });
    });
    const { checkLink } = await import('@/lib/tracker/linkCheck');
    expect(await checkLink('https://example.com/a')).toBe(206);
    expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
    expect(calls[1]?.range).toBe('bytes=0-0');
    expect(calls[0]?.ua).toMatch(/Mozilla/);
  });
  it('a 404 is final and not retried', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => {
      n += 1;
      return new Response(null, { status: 404 });
    });
    const { checkLink } = await import('@/lib/tracker/linkCheck');
    expect(await checkLink('https://example.com/gone')).toBe(404);
    expect(n).toBe(1);
  });
  it('a 5xx is retried once with GET', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (_u: unknown, init: RequestInit) => {
      seen.push(String(init.method));
      return new Response(null, { status: init.method === 'HEAD' ? 502 : 200 });
    });
    const { checkLink } = await import('@/lib/tracker/linkCheck');
    expect(await checkLink('https://example.com/t')).toBe(200);
    expect(seen).toEqual(['HEAD', 'GET']);
  });
});
