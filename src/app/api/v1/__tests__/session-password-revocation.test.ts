import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { credentialStamp, signToken } from '@/lib/auth';

const { findUnique, findMany, revokedFindUnique, revokedUpsert, revokedDeleteMany } = vi.hoisted(() => ({
  findUnique: vi.fn(), findMany: vi.fn(), revokedFindUnique: vi.fn(async (_args?: unknown): Promise<unknown> => null),
  revokedUpsert: vi.fn(async (_args?: unknown) => ({})), revokedDeleteMany: vi.fn(async (_args?: unknown) => ({ count: 0 })),
}));
vi.mock('@/lib/prisma', () => ({ prisma: {
  user: { findUnique }, userOrganization: { findMany },
  revokedSession: { findUnique: revokedFindUnique, upsert: revokedUpsert, deleteMany: revokedDeleteMany },
} }));
import { GET as me } from '../auth/me/route';
import { POST as refresh } from '../auth/refresh/route';
import { POST as logout } from '../auth/logout/route';

beforeEach(() => {
  process.env.JWT_SECRET = 'session-revocation-test-secret';
  vi.clearAllMocks();
});

async function request(path: string) {
  const token = await signToken({
    userId: 'u1', email: 'u@example.test', credentialStamp: credentialStamp('old-hash'),
    memberships: [{ orgId: 'org-a', roleType: 'ADMIN' }],
  });
  return new NextRequest(`http://localhost/api/v1/auth/${path}`, {
    method: path === 'refresh' ? 'POST' : 'GET', headers: { cookie: `msm_token=${token}` },
  });
}

describe('password change revokes authentication endpoints', () => {
  it('rejects an old cookie on session inspection', async () => {
    findUnique.mockResolvedValue({ status: 'ACTIVE', passwordHash: 'new-hash', memberships: [] });
    expect((await me(await request('me'))).status).toBe(401);
  });
  it('cannot refresh an old cookie into a new session', async () => {
    findUnique.mockResolvedValue({ status: 'ACTIVE', passwordHash: 'new-hash' });
    expect((await refresh(await request('refresh'))).status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('signing out ends the session on the server (SEC-07)', () => {
  const signedOut = async (args?: unknown): Promise<unknown> => ({ jti: (args as { where: { jti: string } }).where.jti });

  it('records the token id until the token would have expired, and clears the cookie', async () => {
    const res = await logout(await request('logout'));
    expect(res.status).toBe(200);
    expect(revokedUpsert).toHaveBeenCalledTimes(1);
    const args = revokedUpsert.mock.calls[0][0] as unknown as { create: { jti: string; userId: string; expiresAt: Date } };
    expect(args.create.userId).toBe('u1');
    expect(args.create.jti).toMatch(/^[0-9a-f-]{36}$/);
    const hours = (args.create.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(7.9);
    expect(hours).toBeLessThanOrEqual(8);
    expect(res.headers.get('set-cookie')).toMatch(/msm_token=;.*Max-Age=0/i);
  });

  it('still clears the cookie when there is no valid token', async () => {
    const res = await logout(new NextRequest('http://localhost/api/v1/auth/logout', { method: 'POST', headers: { cookie: 'msm_token=garbage' } }));
    expect(res.status).toBe(200);
    expect(revokedUpsert).not.toHaveBeenCalled();
  });

  it('refuses a signed-out token on session inspection and refresh', async () => {
    findUnique.mockResolvedValue({ status: 'ACTIVE', passwordHash: 'old-hash', memberships: [] });
    revokedFindUnique.mockImplementation(signedOut);
    try {
      expect((await me(await request('me'))).status).toBe(401);
      expect((await refresh(await request('refresh'))).status).toBe(401);
      expect(findMany).not.toHaveBeenCalled();
    } finally {
      revokedFindUnique.mockImplementation(async () => null);
    }
  });

  it('gives every token its own id, so signing out one session leaves others alone', async () => {
    const { verifyToken } = await import('@/lib/auth');
    const payload = { userId: 'u1', email: 'u@example.test', credentialStamp: 'x', memberships: [] };
    const a = await verifyToken(await signToken(payload));
    const b = await verifyToken(await signToken({ ...payload, jti: a!.jti, exp: 1 }));
    expect(a!.jti).toBeTruthy();
    expect(b!.jti).not.toBe(a!.jti);
    expect(b!.exp).toBeGreaterThan(Date.now() / 1000);
  });
});
