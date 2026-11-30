import { execFileSync } from 'node:child_process';
import { DATABASE_URL } from './env';

/** Runs SQL against the local test database and returns the first column of each row. */
export function sql(query: string): string[] {
  const out = execFileSync('psql', [DATABASE_URL, '-tAc', query], { encoding: 'utf8' });
  return out.split('\n').filter((l) => l.length > 0);
}

export function one(query: string): string {
  return sql(query)[0] ?? '';
}

/** Quotes a value for SQL. */
export const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** A short unique suffix so reruns never collide. */
export const uid = () => Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 1e3).toString(36);
