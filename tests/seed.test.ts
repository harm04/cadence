import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assignmentPairs, buildSeedSql, lit, parseWeekLabel } from '@/scripts/generate-seed';
import { loadSeed, parseOwnerLabel } from '@/scripts/seed-schema';

const seed = loadSeed();

describe('seed data', () => {
  it('has the expected counts', () => {
    expect(seed.clients).toHaveLength(29);
    expect(seed.tasks_master).toHaveLength(309);
    expect(new Set(seed.tasks_master.map((t) => t.phase_seq)).size).toBe(13);
    expect(seed.users_profile).toHaveLength(8);
    expect(seed.rules).toHaveLength(6);
  });
  it('contains no secrets', () => {
    for (const u of seed.users_profile) {
      expect(u.work_email).toBeNull();
      expect(u.login_password).toBeNull();
    }
    for (const c of seed.clients) expect(c.portal_email).toBeNull();
  });
  it('parses owner labels into team members', () => {
    expect(parseOwnerLabel('Member 4 / Member 5')).toEqual(['Member 4', 'Member 5']);
    expect(parseOwnerLabel('Member 2, Member 1, Admin')).toEqual(['Member 2', 'Member 1', 'Admin']);
    expect(parseOwnerLabel('Admin')).toEqual(['Admin']);
  });
  it('gives the Admin every client', () => {
    const admin = assignmentPairs(seed).filter(([s]) => s === 'Admin');
    expect(admin).toHaveLength(29);
  });
});

describe('seed.sql generator', () => {
  it('escapes SQL literals', () => {
    expect(lit("Demo Client's Cafe")).toBe("'Demo Client''s Cafe'");
    expect(lit(null)).toBe('null');
    expect(lit(true)).toBe('true');
    expect(lit(12)).toBe('12');
  });
  it('reads week labels', () => {
    expect(parseWeekLabel('Week 4 · 22-30 Nov 2026')).toEqual({ start: '2026-11-22', end: '2026-11-30' });
  });
  it('is deterministic and matches the committed seed.sql', () => {
    const a = buildSeedSql(seed);
    const b = buildSeedSql(seed);
    expect(a).toBe(b);
    expect(readFileSync('supabase/seed.sql', 'utf8')).toBe(a);
  });
  it('inserts every client and task', () => {
    const sql = buildSeedSql(seed);
    for (const c of seed.clients) expect(sql).toContain(`'${c.client_code}'`);
    for (const t of seed.tasks_master) expect(sql).toContain(`'${t.task_code}'`);
  });
});

describe('create-users password generator', () => {
  it('makes 12 characters with no ambiguous letters or digits', async () => {
    const { generatePassword } = await import('@/scripts/create-users');
    for (let i = 0; i < 50; i += 1) {
      const p = generatePassword();
      expect(p).toHaveLength(12);
      expect(p).not.toMatch(/[0O1lI]/);
    }
  });
});
