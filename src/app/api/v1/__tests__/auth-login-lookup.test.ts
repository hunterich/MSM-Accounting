/** SEC-07: case-insensitive sign-in email and equal work for unknown accounts. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(),
  comparePassword: vi.fn(), hashPassword: vi.fn(async () => 'decoy-hash'),
}));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: mocks.findUnique, findFirst: mocks.findFirst, update: mocks.update } } }));
vi.mock('@/lib/password', () => ({ comparePassword: mocks.comparePassword, hashPassword: mocks.hashPassword }));
vi.mock('@/lib/auth', () => ({
  COOKIE_NAME: 'msm_token',
  signToken: vi.fn(async () => 'signed-token'),
  credentialStamp: vi.fn(() => 'stamp'),
}));
const { POST: login } = await import('../auth/login/route');

let n = 0;
const signIn = (email: string, password = 'Secret123') =>
  login(new NextRequest('http://localhost/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }));
const account = (email: string) => ({
  id: 'u1', email, fullName: 'Budi', status: 'ACTIVE', passwordHash: 'real-hash', mustChangePassword: false, memberships: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findUnique.mockResolvedValue(null);
  mocks.findFirst.mockResolvedValue(null);
  mocks.comparePassword.mockResolvedValue(true);
});

describe('sign-in email lookup', () => {
  it('finds a lowercase account when the email is typed with capitals', async () => {
    const stored = `budi-${++n}@company.test`;
    mocks.findUnique.mockImplementation(async (args: { where: { email: string } }) => (args.where.email === stored ? account(stored) : null));
    const res = await signIn(stored.toUpperCase());
    expect(res.status).toBe(200);
    expect(mocks.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: stored } }));
  });

  it('falls back to a case-insensitive match for an older mixed-case account', async () => {
    const stored = `Legacy.User-${++n}@Company.test`;
    mocks.findFirst.mockResolvedValue(account(stored));
    const res = await signIn(stored.toLowerCase());
    expect(res.status).toBe(200);
    expect(mocks.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { email: { equals: stored.toLowerCase(), mode: 'insensitive' } },
      orderBy: { createdAt: 'asc' },
    }));
  });
});

describe('unknown accounts cost the same password check', () => {
  it('runs one password comparison against a decoy when no account exists', async () => {
    const res = await signIn(`nobody-${++n}@company.test`);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('Invalid email or password');
    expect(mocks.comparePassword).toHaveBeenCalledTimes(1);
    expect(mocks.comparePassword).toHaveBeenCalledWith('Secret123', 'decoy-hash');
  });

  it('runs exactly one comparison for a real account with a wrong password too', async () => {
    const stored = `real-${++n}@company.test`;
    mocks.findUnique.mockResolvedValue(account(stored));
    mocks.comparePassword.mockResolvedValue(false);
    expect((await signIn(stored, 'Wrong123')).status).toBe(401);
    expect(mocks.comparePassword).toHaveBeenCalledTimes(1);
  });
});
