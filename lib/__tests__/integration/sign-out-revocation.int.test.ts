/**
 * SEC-07: signing out ends that session on the server (real PostgreSQL).
 * Before, logout only cleared the cookie and a copied token kept working for
 * up to 8 hours.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { prisma, createTestOrg, cleanupOrg, disconnect } from './harness';
import { hashPassword } from '../../password';
import { COOKIE_NAME, credentialStamp, signToken, verifyToken } from '../../auth';
import { middleware } from '../../../src/middleware';
import { GET as me } from '../../../src/app/api/v1/auth/me/route';
import { POST as refresh } from '../../../src/app/api/v1/auth/refresh/route';
import { POST as logout } from '../../../src/app/api/v1/auth/logout/route';

process.env.JWT_SECRET = 'integration-sign-out-revocation-secret';
let org: Awaited<ReturnType<typeof createTestOrg>>;
let userId: string;
let passwordHash: string;

const cookieRequest = (path: string, token: string, method = 'GET') => new NextRequest(`http://localhost/api/v1/${path}`, {
  method, headers: { cookie: `${COOKIE_NAME}=${token}`, 'x-active-org': org.orgId },
});
const session = () => signToken({
  userId, email: 'signout@test.local', credentialStamp: credentialStamp(passwordHash),
  memberships: [{ orgId: org.orgId, roleType: 'ADMIN' }],
});

beforeAll(async () => {
  org = await createTestOrg();
  passwordHash = await hashPassword('original123');
  const user = await prisma.user.create({ data: { email: `signout-${randomUUID()}@test.local`, fullName: 'Sign-out test', passwordHash } });
  userId = user.id;
  const role = await prisma.role.create({ data: { organizationId: org.orgId, name: 'Administrator', roleType: 'ADMIN' } });
  await prisma.userOrganization.create({ data: { userId, organizationId: org.orgId, roleId: role.id } });
});

afterAll(async () => {
  await prisma.revokedSession.deleteMany({ where: { userId } });
  if (org) await cleanupOrg(org.orgId);
  await prisma.user.deleteMany({ where: { id: userId } });
  await disconnect();
});

describe('sign-out revokes the session server-side', () => {
  it('refuses the signed-out token everywhere, and only that token', async () => {
    const signedOut = await session();
    const otherDevice = await session();
    expect((await middleware(cookieRequest('customers', signedOut))).status).not.toBe(401);

    expect((await logout(cookieRequest('auth/logout', signedOut, 'POST'))).status).toBe(200);

    const row = await prisma.revokedSession.findUniqueOrThrow({ where: { jti: (await verifyToken(signedOut))!.jti! } });
    expect(row.userId).toBe(userId);
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now());

    expect((await middleware(cookieRequest('customers', signedOut))).status).toBe(401);
    expect((await me(cookieRequest('auth/me', signedOut))).status).toBe(401);
    expect((await refresh(cookieRequest('auth/refresh', signedOut, 'POST'))).status).toBe(401);

    // Another session of the same user (another browser or device) still works.
    expect((await middleware(cookieRequest('customers', otherDevice))).status).not.toBe(401);
    expect((await me(cookieRequest('auth/me', otherDevice))).status).toBe(200);
  });

  it('prunes expired sign-out records when someone signs out', async () => {
    await prisma.revokedSession.create({ data: { jti: `expired-${randomUUID()}`, userId, expiresAt: new Date(Date.now() - 60_000) } });
    await logout(cookieRequest('auth/logout', await session(), 'POST'));
    expect(await prisma.revokedSession.count({ where: { userId, expiresAt: { lt: new Date() } } })).toBe(0);
  });
});
