import { describe, expect, it } from 'vitest';
import { passwordSchema } from '../password';

describe('passwordSchema', () => {
  it('accepts a password with letters and numbers, min 8 chars', () => {
    expect(passwordSchema.safeParse('River-Canvas-482').success).toBe(true);
  });

  it('rejects fewer than 8 characters', () => {
    const r = passwordSchema.safeParse('ab12');
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(/8 characters/);
  });

  it('rejects letters-only', () => {
    const r = passwordSchema.safeParse('onlyletters');
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(/number/);
  });

  it('rejects numbers-only', () => {
    const r = passwordSchema.safeParse('12345678');
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(/letter/);
  });

  it.each(['password123', 'PASSWORD123', '  Password123  ', 'qwerty123', 'secret123'])(
    'rejects the common password %s', (password) => {
      const result = passwordSchema.safeParse(password);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues.some((issue) => issue.message.includes('too common'))).toBe(true);
    },
  );

  it('does not change accepted passwords', () => {
    const password = '  River-Canvas-482  ';
    expect(passwordSchema.parse(password)).toBe(password);
  });
});
