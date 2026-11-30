/**
 * Sign-in lookups (SEC-07). Accounts are stored with lowercase emails, but the
 * login form looked up exactly what was typed, so "Budi@company.com" failed for
 * the account "budi@company.com". The exact lowercase match is tried first; the
 * case-insensitive fallback only finds older rows saved with capitals, and
 * returns the oldest one if more than one differs only by case.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { comparePassword, hashPassword } from './password';

export async function findUserForSignIn<T extends Prisma.UserInclude>(email: string, include: T) {
  const normalized = email.trim().toLowerCase();
  return (
    (await prisma.user.findUnique({ where: { email: normalized }, include })) ??
    (await prisma.user.findFirst({
      where: { email: { equals: normalized, mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
      include,
    }))
  );
}

let decoyHash: Promise<string> | null = null;

/**
 * Spend the same bcrypt work as a real password check when there is no account
 * (or no password) to check, so response time does not reveal which emails
 * have accounts. The decoy can never match: it hashes a random secret.
 */
export async function spendPasswordCheckTime(password: string): Promise<void> {
  decoyHash ??= hashPassword(`no-account-${randomUUID()}`);
  await comparePassword(password, await decoyHash);
}
