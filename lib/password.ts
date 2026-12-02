import { z } from 'zod';
import { isDemoPassword } from './demo-credentials';

// A small local denylist of commonly guessed choices. Compare normalized values
// only for this check; never alter the password that is stored or verified.
const COMMON_PASSWORDS = new Set([
  'password1', 'password12', 'password123', 'password1234', 'password12345',
  'password2024', 'password2025', 'password2026', 'qwerty123', 'qwerty1234',
  'qwerty12345', 'qwertyuiop1', '12345678a', '123456789a', '1234567890a',
  '123456abc', 'abc12345', 'abc123456', 'letmein1', 'welcome1', 'welcome123',
  'iloveyou1', 'monkey123', 'dragon123', 'football1', 'secret123',
]);

/**
 * Shared password policy: min 8 chars, at least one letter and one number.
 * Single source of truth for every new-password input (admin reset + self change).
 * Symbols are allowed but not required. Published demo and common passwords are refused.
 */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .refine((p) => !isDemoPassword(p), 'This is a published demo password; choose another one')
  .refine((p) => !COMMON_PASSWORDS.has(p.trim().toLowerCase()), 'This password is too common; choose another one');

export const hashPassword = async (plain: string) => {
  const bcrypt = await import('bcryptjs');
  return bcrypt.hash(plain, 12);
};

export const comparePassword = async (plain: string, hash: string) => {
  const bcrypt = await import('bcryptjs');
  return bcrypt.compare(plain, hash);
};
