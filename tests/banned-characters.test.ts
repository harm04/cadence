import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Spec 0.2 and acceptance item 14: no em dash, no en dash and no emoji anywhere in the
 * source, SQL, seed data or docs.
 */
const ROOTS = ['app', 'components', 'lib', 'scripts', 'supabase', 'tests', 'middleware.ts', 'README.md', 'tailwind.config.ts', '.env.example'];
const EXT = /\.(ts|tsx|css|sql|json|md|mjs|example)$/;
const EM_DASH = String.fromCharCode(0x2014);
const EN_DASH = String.fromCharCode(0x2013);
const EMOJI = /\p{Extended_Pictographic}/u;

function files(path: string): string[] {
  const st = statSync(path);
  if (st.isFile()) return [path];
  return readdirSync(path).flatMap((name) => files(join(path, name)));
}

const all = ROOTS.flatMap((r) => files(r)).filter((f) => EXT.test(f) || f.endsWith('.env.example'));

describe('banned characters', () => {
  it('scans a meaningful number of files', () => {
    expect(all.length).toBeGreaterThan(40);
  });
  it('has no em dash', () => {
    const hits = all.filter((f) => readFileSync(f, 'utf8').includes(EM_DASH));
    expect(hits).toEqual([]);
  });
  it('has no en dash', () => {
    const hits = all.filter((f) => readFileSync(f, 'utf8').includes(EN_DASH));
    expect(hits).toEqual([]);
  });
  it('has no emoji', () => {
    const hits = all.filter((f) => EMOJI.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
