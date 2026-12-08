import 'server-only';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Checks a proof link and returns its HTTP status code (spec 3.3: "HTTP check
 * on add"). Server only. Refuses private, loopback and link-local addresses
 * so a pasted link can never reach internal services (SSRF guard), follows
 * at most 3 redirects and re-checks every hop.
 *
 * Returns 0 when the site could not be reached (DNS failure, timeout, refused).
 */
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export class UnsafeUrlError extends Error {}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a = 0, b = 0] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6 === '::' || v6 === '::1') return true;
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return (
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe8') ||
    v6.startsWith('fe9') ||
    v6.startsWith('fea') ||
    v6.startsWith('feb') ||
    v6.startsWith('ff')
  );
}

/** Throws UnsafeUrlError for anything that is not a public http(s) URL. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError('That is not a valid link.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('Links must start with http:// or https://.');
  if (url.username || url.password) throw new UnsafeUrlError('Links with a username or password are not allowed.');
  if (url.port && url.port !== '80' && url.port !== '443') throw new UnsafeUrlError('Links must use the standard web port.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new UnsafeUrlError('Links to private addresses are not allowed.');
  }
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (addresses.some(isPrivateAddress)) throw new UnsafeUrlError('Links to private addresses are not allowed.');
  return url;
}

async function request(url: URL, method: 'HEAD' | 'GET', range = false): Promise<Response> {
  return fetch(url, {
    method,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'user-agent': USER_AGENT,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
      ...(range ? { range: 'bytes=0-0' } : {}),
    },
    cache: 'no-store',
  });
}

export async function checkLink(raw: string): Promise<number> {
  let url = await assertPublicUrl(raw);
  let last = 0;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let res = await request(url, 'HEAD');
      // Many sites refuse HEAD or bots; ask again with a one byte GET before giving up.
      // 404 and 410 are final (the page is gone).
      if ((res.status >= 400 && res.status !== 404 && res.status !== 410) || res.status >= 500) {
        res = await request(url, 'GET', true);
        await res.body?.cancel();
      }
      last = res.status;
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        url = await assertPublicUrl(new URL(location, url).toString());
        continue;
      }
      return res.status;
    }
    return last; // too many redirects: report the last redirect code
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw err;
    return 0;
  }
}
