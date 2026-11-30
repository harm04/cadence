import { describe, expect, it } from 'vitest';
import { firstPhaseTaskSchema, nextTaskCode } from '@/lib/manage/firstTask';
import { AMBIGUOUS, generatePassword } from '@/lib/manage/password';
import { decryptSecret, encryptSecret, maskSecret } from '@/lib/settings';

describe('first phase and task', () => {
  it('numbers the first task TASK-001 and continues after existing codes', () => {
    expect(nextTaskCode([])).toBe('TASK-001');
    expect(nextTaskCode(['TASK-001', 'TASK-014'])).toBe('TASK-015');
    expect(nextTaskCode(['nope', 'TASK-7'])).toBe('TASK-008');
  });
  it('requires a phase code, phase name, title and owner', () => {
    expect(firstPhaseTaskSchema.safeParse({ phaseCode: '', phaseName: '', title: '', ownerLabel: '' }).success).toBe(false);
    expect(firstPhaseTaskSchema.safeParse({ phaseCode: '1P', phaseName: 'Start', title: 'Kickoff', ownerLabel: 'Admin' }).success).toBe(
      false,
    );
    const good = firstPhaseTaskSchema.safeParse({ phaseCode: 'p1', phaseName: 'Onboarding', title: 'Kickoff', ownerLabel: 'Admin' });
    expect(good.success).toBe(true);
    if (good.success) expect(good.data.phaseCode).toBe('P1');
  });
});

describe('password generator', () => {
  it('makes 12 characters with no look-alikes and every kind of character', () => {
    for (let i = 0; i < 200; i += 1) {
      const p = generatePassword();
      expect(p).toHaveLength(12);
      expect(AMBIGUOUS.test(p)).toBe(false);
      expect(/[A-Z]/.test(p) && /[a-z]/.test(p) && /[2-9]/.test(p) && /[#$%*+\-=?@]/.test(p)).toBe(true);
    }
  });
  it('does not repeat', () => {
    expect(new Set(Array.from({ length: 100 }, () => generatePassword())).size).toBe(100);
  });
});

describe('settings secrets', () => {
  process.env.SETTINGS_ENCRYPTION_KEY = 'test-key-at-least-16-chars';
  it('round-trips through AES-GCM as a bytea hex literal', () => {
    const enc = encryptSecret('gsk_abcdef1234567890');
    expect(enc.startsWith('\\x')).toBe(true);
    expect(enc).not.toContain('gsk_');
    expect(decryptSecret(enc)).toBe('gsk_abcdef1234567890');
  });
  it('refuses tampered values', () => {
    const enc = encryptSecret('secret-value');
    const bad = enc.slice(0, -2) + (enc.endsWith('0') ? '1' : '0');
    expect(decryptSecret(bad)).toBeNull();
  });
  it('masks keys like gsk_••••4f2a', () => {
    expect(maskSecret('gsk_1234567890abcd4f2a')).toBe('gsk_••••4f2a');
    expect(maskSecret(null)).toBeNull();
  });
});
