import { describe, expect, it } from 'vitest';
import { AMBIGUOUS, generatePassword } from '@/lib/manage/password';
import { decryptSecret, encryptSecret, maskSecret } from '@/lib/settings';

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
