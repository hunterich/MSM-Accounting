import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { credentialStamp, signToken } from '../auth';

const { findUnique, revokedFindUnique } = vi.hoisted(() => ({ findUnique: vi.fn(), revokedFindUnique: vi.fn(async (_args?: unknown): Promise<unknown> => null) }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique }, revokedSession: { findUnique: revokedFindUnique } } }));
vi.mock('../prisma', () => ({ prisma: { user: { findUnique }, revokedSession: { findUnique: revokedFindUnique } } }));
import { middleware } from '../../src/middleware';

const activeUser = () => ({ status: 'ACTIVE', passwordHash: 'hash', mustChangePassword: false, memberships: [{ organizationId: 'o1', role: { roleType: 'ADMIN' } }] });
async function request(path = '/api/v1/users', headers: Record<string, string> = {}) {
  const token = await signToken({ userId: 'u1', email: 'admin@example.test', credentialStamp: credentialStamp('hash'), memberships: [{ orgId: 'o1', roleType: 'ADMIN' }] });
  return new NextRequest(`http://localhost${path}`, { headers: { cookie: `msm_token=${token}`, ...headers } });
}
beforeEach(() => {
  process.env.JWT_SECRET = 'middleware-security-tests-secret-value';
  findUnique.mockReset();
  findUnique.mockResolvedValue(activeUser());
});
describe('live session access', () => {
  it('rejects a session after the password changes', async () => {
    findUnique.mockResolvedValue({ ...activeUser(), passwordHash: 'new-hash' });
    expect((await middleware(await request())).status).toBe(401);
  });
  it('blocks a removed admin with a still-valid signed token', async () => {
    findUnique.mockResolvedValue({ ...activeUser(), memberships: [] });
    const res = await middleware(await request('/api/v1/users', { 'x-active-org': 'o1' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'ORG_MEMBERSHIP' });
  });
  it('overwrites stale admin and spoofed identity with current database values', async () => {
    findUnique.mockResolvedValue({ ...activeUser(), memberships: [{ organizationId: 'o1', role: { roleType: 'VIEWER' } }] });
    const res = await middleware(await request('/api/v1/users', { 'x-role-type': 'ADMIN', 'x-user-id': 'attacker', 'x-org-id': 'foreign' }));
    expect(res.headers.get('x-middleware-request-x-role-type')).toBe('VIEWER');
    expect(res.headers.get('x-middleware-request-x-user-id')).toBe('u1');
    expect(res.headers.get('x-middleware-request-x-org-id')).toBe('o1');
  });
  it('blocks inactive accounts even with active membership', async () => {
    findUnique.mockResolvedValue({ ...activeUser(), status: 'INACTIVE' });
    expect((await middleware(await request())).status).toBe(403);
  });
  it('blocks a deleted account', async () => {
    findUnique.mockResolvedValue(null);
    expect((await middleware(await request())).status).toBe(403);
  });
  it('requires password change for business APIs, allowing the password endpoint', async () => {
    findUnique.mockResolvedValue({ ...activeUser(), mustChangePassword: true });
    const res = await middleware(await request());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    expect((await middleware(await request('/api/v1/users/me/password'))).headers.get('x-middleware-next')).toBe('1');
  });
  it.each([
    { orgIds: ['o1', 'o2'] },
    { orgIds: [] },
  ])('lets users change a temporary password before selecting a company ($orgIds)', async ({ orgIds }) => {
    findUnique.mockResolvedValue({
      ...activeUser(), mustChangePassword: true,
      memberships: orgIds.map(organizationId => ({ organizationId, role: { roleType: 'ADMIN' } })),
    });
    const path = '/api/v1/users/me/password';
    const res = await middleware(await request(path, { 'x-user-id': 'other-user', 'x-org-id': 'foreign', 'x-role-type': 'ADMIN' }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.headers.get('x-middleware-request-x-user-id')).toBe('u1');
    expect(res.headers.get('x-middleware-request-x-org-id')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-role-type')).toBeNull();
    expect((await middleware(new NextRequest('http://localhost' + path))).status).toBe(401);
  });
  it('keeps company creation available for active users without memberships', async () => {
    findUnique.mockResolvedValue({ ...activeUser(), memberships: [] });
    const res = await middleware(await request('/api/v1/organizations', { 'x-org-id': 'foreign', 'x-role-type': 'ADMIN' }));
    expect(res.headers.get('x-middleware-request-x-org-id')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-role-type')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-id')).toBe('u1');
  });
});

describe('schedule enforcement at request admission', () => {
  const staff = (timezone = 'Asia/Jakarta') => ({
    ...activeUser(), memberships: [{
      organizationId: 'o1', organization: { timezone },
      role: { roleType: 'CUSTOM', allowedDays: ['Mon'], startTime: '08:00', endTime: '17:00' },
    }],
  });
  afterEach(() => vi.useRealTimers());
  it.each(['/api/v1/invoices', '/api/v1/customers', '/api/v1/approvals/a1/approve', '/api/v1/integrations/shop/import'])('denies %s outside hours even with stale ADMIN token', async path => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
    findUnique.mockResolvedValue(staff());
    const response = await middleware(await request(path));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'ACCESS_SCHEDULE_DENIED' });
  });
  it('allows a request before cutoff; a new request at cutoff is denied', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T09:59:59Z'));
    findUnique.mockResolvedValue(staff());
    const admitted = await middleware(await request('/api/v1/integrations/shop/import'));
    expect(admitted.headers.get('x-middleware-next')).toBe('1');
    vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
    expect(admitted.headers.get('x-middleware-next')).toBe('1');
    expect((await middleware(await request('/api/v1/integrations/shop/import'))).status).toBe(403);
  });
  it('uses live company timezone and role edits on the next request', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T01:00:00Z'));
    findUnique.mockResolvedValue(staff());
    expect((await middleware(await request())).headers.get('x-middleware-next')).toBe('1');
    findUnique.mockResolvedValue(staff('America/New_York'));
    expect((await middleware(await request())).status).toBe(403);
  });
  it('exposes only schedule metadata on its authenticated no-store probe outside hours', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
    findUnique.mockResolvedValue(staff());
    const response = await middleware(await request('/api/v1/access-schedule'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ allowed: false, exempt: false, timezone: 'Asia/Jakarta' });
    expect((await middleware(new NextRequest('http://localhost/api/v1/access-schedule'))).status).toBe(401);
  });
  it('keeps password change and company selection available outside hours', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
    findUnique.mockResolvedValue(staff());
    expect((await middleware(await request('/api/v1/users/me/password'))).headers.get('x-middleware-next')).toBe('1');
    expect((await middleware(await request('/api/v1/organizations'))).headers.get('x-middleware-next')).toBe('1');
  });
  it('an ADMIN remains exempt from schedule restrictions', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
    const user = staff(); user.memberships[0].role.roleType = 'ADMIN';
    findUnique.mockResolvedValue(user);
    expect((await middleware(await request())).headers.get('x-middleware-next')).toBe('1');
  });
});

describe('signed-out sessions (SEC-07)', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'middleware-security-tests-secret-value';
    findUnique.mockResolvedValue(activeUser());
  });
  afterEach(() => { revokedFindUnique.mockResolvedValue(null); });

  it('refuses a token whose session was signed out, by its jti', async () => {
    const req = await request('/api/v1/customers', { 'x-active-org': 'o1' });
    revokedFindUnique.mockImplementation(async (args?: unknown) => ({ jti: (args as { where: { jti: string } }).where.jti }));
    const res = await middleware(req);
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Signed out/);
    expect(revokedFindUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { jti: expect.any(String) } }));
  });

  it('still admits a live session', async () => {
    const res = await middleware(await request('/api/v1/customers', { 'x-active-org': 'o1' }));
    expect(res.status).not.toBe(401);
  });
});
