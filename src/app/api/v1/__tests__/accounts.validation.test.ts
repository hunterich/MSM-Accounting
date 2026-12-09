import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/prisma', () => {
  const prisma: Record<string, unknown> = {
    account: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
    },
    journalLine: {
      count: vi.fn(),
    },
    auditLog: { create: vi.fn(async () => ({})) },
  };
  // Account writes run in a transaction with their audit row (issue #237).
  prisma.$transaction = vi.fn(async (cb: (tx: unknown) => unknown) => cb(prisma));
  return { prisma };
});

vi.mock('@/lib/cors', () => ({
  withCors: (res: Response) => res,
  corsPreflightResponse: () => new Response(null, { status: 204 }),
  CORS_HEADERS: {},
}));

vi.mock('@/lib/api-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-utils')>();
  return {
    ...actual,
    logAudit: vi.fn(),
  };
});

import { prisma } from '@/lib/prisma';
import { POST as createAccount } from '../accounts/route';
import { PUT as updateAccount, DELETE as deleteAccount } from '../accounts/[id]/route';

function makeReq(orgId: string, method = 'GET', body?: unknown) {
  const init = { method, headers: { 'x-org-id': orgId, 'x-user-id': 'u1', 'x-role-type': 'ADMIN' } } as any;
  if (body !== undefined) {
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return new NextRequest('http://localhost/api/v1/accounts', init);
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const baseAccounts = [
  {
    id: 'root-asset',
    code: '1000',
    name: 'Assets',
    type: 'Asset',
    parentId: null,
    level: 0,
    isPostable: false,
    isActive: true,
    reportGroup: 'Balance Sheet',
    reportSubGroup: null,
    normalSide: 'Debit',
    hasPostings: false,
  },
  {
    id: 'cash',
    code: '1100',
    name: 'Cash',
    type: 'Asset',
    parentId: 'root-asset',
    level: 1,
    isPostable: true,
    isActive: true,
    reportGroup: 'Current Assets',
    reportSubGroup: null,
    normalSide: 'Debit',
    hasPostings: false,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('accounts route validation', () => {
  it('rejects cash classifications on non-asset accounts', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue(baseAccounts as never);
    const res = await createAccount(makeReq('org-a', 'POST', {
      code: '2100', name: 'Loan', type: 'Liability', isPostable: true,
      isActive: true, reportGroup: 'Liabilities', cashFlowClass: 'CASH',
    }));
    expect(res.status).toBe(400);
    expect(prisma.account.create).not.toHaveBeenCalled();
  });

  it('saves an explicit cash classification', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue(baseAccounts as never);
    vi.mocked(prisma.account.create).mockResolvedValue({ id: 'bank' } as never);
    const res = await createAccount(makeReq('org-a', 'POST', {
      code: '100002', name: 'Rekening', type: 'Asset', parentId: 'root-asset',
      isPostable: true, isActive: true, reportGroup: 'Aset Lancar', cashFlowClass: 'CASH',
    }));
    expect(res.status).toBe(201);
    expect(prisma.account.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cashFlowClass: 'CASH' }) }));
  });

  it('creates an account without a report group under a non-prefix parent', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue([{ ...baseAccounts[0], code: '1-0000' }] as never);
    vi.mocked(prisma.account.create).mockResolvedValue({ id: 'inventory' } as never);
    const res = await createAccount(makeReq('org-a', 'POST', {
      code: '1-1300', name: 'Inventory', type: 'Asset', parentId: 'root-asset',
    }));
    expect(res.status).toBe(201);
    expect(prisma.account.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reportGroup: null, parentId: 'root-asset' }),
    }));
  });

  it('edits and classifies an existing standard account with a null report group', async () => {
    const root = { ...baseAccounts[0], code: '1-0000', type: 'ASSET', normalSide: 'DEBIT', reportGroup: null };
    const inventory = { ...baseAccounts[1], id: 'inventory', code: '1-1300', name: 'Inventory', type: 'ASSET', normalSide: 'DEBIT', reportGroup: null };
    vi.mocked(prisma.account.findFirst).mockResolvedValue({ ...inventory, journalLines: [] } as never);
    vi.mocked(prisma.account.findMany).mockResolvedValue([root, inventory] as never);
    vi.mocked(prisma.account.update).mockResolvedValue(inventory as never);

    for (const body of [{ name: 'Stock' }, { reportGroup: 'Current Assets' }, { isActive: false }, { reportGroup: '' }]) {
      const res = await updateAccount(makeReq('org-a', 'PUT', body), params('inventory'));
      expect(res.status).toBe(200);
    }
    expect(vi.mocked(prisma.account.update).mock.calls[0][0].data).toEqual(expect.objectContaining({ name: 'Stock', reportGroup: null }));
    expect(vi.mocked(prisma.account.update).mock.calls[1][0].data).toEqual(expect.objectContaining({ reportGroup: 'Current Assets' }));
    expect(vi.mocked(prisma.account.update).mock.calls[3][0].data).toEqual(expect.objectContaining({ reportGroup: null }));
  });

  it('rejects creating a child under a postable parent', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue(baseAccounts as never);

    const res = await createAccount(makeReq('org-a', 'POST', {
      code: '110001',
      name: 'Cash Drawer',
      type: 'Asset',
      parentId: 'cash',
      isPostable: true,
      isActive: true,
      reportGroup: 'Current Assets',
    }));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'Cannot use a postable account as parent.' });
    expect(prisma.account.create).not.toHaveBeenCalled();
  });

  it('derives normal side and level when creating an account', async () => {
    vi.mocked(prisma.account.findMany).mockResolvedValue(baseAccounts as never);
    vi.mocked(prisma.account.create).mockResolvedValue({ id: 'bank' } as never);

    const res = await createAccount(makeReq('org-a', 'POST', {
      code: '100001',
      name: 'Bank',
      type: 'Asset',
      parentId: 'root-asset',
      isPostable: true,
      isActive: true,
      reportGroup: 'Current Assets',
      normalSide: 'Credit',
    }));

    expect(res.status).toBe(201);
    expect(prisma.account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          normalSide: 'DEBIT',
          type: 'ASSET',
          level: 1,
        }),
      }),
    );
  });

  it('rejects changing parent for an account that already has postings', async () => {
    vi.mocked(prisma.account.findFirst).mockResolvedValue({
      ...baseAccounts[1],
      journalLines: [{ id: 'jl-1' }],
    } as never);
    vi.mocked(prisma.account.findMany).mockResolvedValue(baseAccounts as never);

    const res = await updateAccount(makeReq('org-a', 'PUT', {
      parentId: null,
    }), params('cash'));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'Parent is locked because this account already has postings.' });
    expect(prisma.account.update).not.toHaveBeenCalled();
  });

  it('blocks deleting an account referenced by journal entries', async () => {
    vi.mocked(prisma.account.findFirst).mockResolvedValue(baseAccounts[1] as never);
    vi.mocked(prisma.account.count).mockResolvedValue(0);
    vi.mocked(prisma.journalLine.count).mockResolvedValue(3);

    const res = await deleteAccount(makeReq('org-a', 'DELETE'), params('cash'));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'Cannot delete account that is referenced by journal entries' });
    expect(prisma.account.delete).not.toHaveBeenCalled();
  });
});
