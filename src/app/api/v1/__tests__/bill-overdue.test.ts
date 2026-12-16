import { Prisma, type Bill, type BillStatus } from '@prisma/client';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  bill: { findMany: vi.fn(), count: vi.fn(), findFirst: vi.fn() },
  aPPaymentAllocation: { findMany: vi.fn() },
  debitNote: { findMany: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { GET as listBills } from '../bills/route';
import { GET as getBill } from '../bills/[id]/route';
import { GET as getSettlement } from '../bills/[id]/settlement/route';

const past = new Date('2026-12-15');
const today = new Date('2026-12-16');
const params = { params: Promise.resolve({ id: 'B-1' }) };

function request(path = '') {
  return new NextRequest(`http://localhost/api/v1/bills${path}`, {
    headers: { 'x-org-id': 'org-a', 'x-user-id': 'u1', 'x-role-type': 'ADMIN' },
  });
}

function bill(id: string, status: BillStatus, dueDate: Date | null, totalAmount = 100): Pick<Bill, 'id' | 'status' | 'dueDate' | 'totalAmount'> {
  return { id, status, dueDate, totalAmount: new Prisma.Decimal(totalAmount) };
}

beforeEach(() => {
  vi.resetAllMocks();
  // Midnight on December 16 in Jakarta.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T17:00:00Z'));
});
afterEach(() => vi.useRealTimers());

it('derives overdue status only for past-due, open bills with a positive total', async () => {
  const rows = [
    bill('late', 'OPEN', past),
    bill('today', 'OPEN', today),
    bill('legacy', 'OVERDUE', null),
    bill('rescheduled', 'OVERDUE', today),
    bill('zero', 'OPEN', past, 0),
    bill('paid', 'PAID', past),
    bill('draft', 'DRAFT', past),
    bill('pending', 'PENDING', past),
    bill('approval', 'PENDING_APPROVAL', past),
    bill('void', 'VOID', past),
  ];
  db.bill.findMany.mockResolvedValue(rows);
  db.bill.count.mockResolvedValue(rows.length);

  const res = await listBills(request(), undefined);
  expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(data.map(({ status }: { status: BillStatus }) => status)).toEqual([
    'OVERDUE', 'OPEN', 'OPEN', 'OPEN', 'OPEN', 'PAID', 'DRAFT', 'PENDING', 'PENDING_APPROVAL', 'VOID',
  ]);
});

it.each([
  ['OVERDUE', { dueDate: { lt: today }, totalAmount: { gt: 0 } }],
  ['OPEN', { OR: [{ dueDate: null }, { dueDate: { gte: today } }, { totalAmount: { lte: 0 } }] }],
])('combines the %s filter with search and company scope before applying pagination', async (status, condition) => {
  db.bill.findMany.mockResolvedValue([]);
  db.bill.count.mockResolvedValue(15);

  const res = await listBills(request(`?status=${status}&search=Acme&vendorId=v1&page=2&limit=10`), undefined);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ total: 15, page: 2, limit: 10 });
  const where = {
    organizationId: 'org-a',
    deletedAt: null,
    vendorId: 'v1',
    AND: [{ status: { in: ['OPEN', 'OVERDUE'] }, ...condition }],
    OR: [
      { number: { contains: 'Acme', mode: 'insensitive' } },
      { vendor: { name: { contains: 'Acme', mode: 'insensitive' } } },
    ],
  };
  expect(db.bill.findMany).toHaveBeenCalledWith(expect.objectContaining({ where, skip: 10, take: 10 }));
  expect(db.bill.count).toHaveBeenCalledWith({ where });
});

it('shows the same overdue status in bill detail and settlement at Jakarta midnight', async () => {
  const stored = bill('B-1', 'OPEN', past);
  db.bill.findFirst.mockResolvedValue(stored);
  db.aPPaymentAllocation.findMany.mockResolvedValue([]);
  db.debitNote.findMany.mockResolvedValue([]);

  vi.setSystemTime(new Date('2026-12-15T16:59:59Z'));
  expect(await (await getBill(request('/B-1'), params)).json()).toMatchObject({ status: 'OPEN' });
  vi.setSystemTime(new Date('2026-12-15T17:00:00Z'));
  expect(await (await getBill(request('/B-1'), params)).json()).toMatchObject({ status: 'OVERDUE' });
  expect(await (await getSettlement(request('/B-1/settlement'), params)).json()).toMatchObject({ state: 'OVERDUE', owing: 100 });
  expect(stored.status).toBe('OPEN');
});
