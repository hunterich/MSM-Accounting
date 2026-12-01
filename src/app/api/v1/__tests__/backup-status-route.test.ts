import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/prisma', () => ({ prisma: {
  user: { findUnique: vi.fn() }, backupRecord: { findFirst: vi.fn() },
} }));
vi.mock('@/lib/cors', () => ({ withCors: (response: Response) => response, corsPreflightResponse: () => new Response(null, { status: 204 }) }));

import { prisma } from '@/lib/prisma';
import { GET } from '../backup/status/route';

const req = new NextRequest('http://localhost/api/v1/backup/status', {
  headers: { 'x-org-id': 'org', 'x-user-id': 'user', 'x-role-type': 'ADMIN' },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('PLATFORM_ADMIN_EMAILS', 'admin@example.test');
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ email: 'admin@example.test' } as never);
});
afterEach(() => vi.unstubAllEnvs());

it('returns the latest successful and latest attempted backup independently', async () => {
  const success = new Date('2026-11-01T00:00:00Z');
  const failed = new Date('2026-11-02T00:00:00Z');
  vi.mocked(prisma.backupRecord.findFirst)
    .mockResolvedValueOnce({ createdAt: success } as never)
    .mockResolvedValueOnce({ createdAt: failed, status: 'FAILED' } as never);
  const response = await GET(req, undefined);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ lastSuccess: success.toISOString(), latest: { createdAt: failed.toISOString(), status: 'FAILED' } });
  expect(prisma.backupRecord.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'SUCCESS' }, orderBy: { createdAt: 'desc' } }));
});

it('reports no backup records', async () => {
  vi.mocked(prisma.backupRecord.findFirst).mockResolvedValue(null);
  expect(await (await GET(req, undefined)).json()).toEqual({ lastSuccess: null, latest: null });
});

it('denies organization admins who are not platform admins', async () => {
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ email: 'other@example.test' } as never);
  expect((await GET(req, undefined)).status).toBe(403);
  expect(prisma.backupRecord.findFirst).not.toHaveBeenCalled();
});
