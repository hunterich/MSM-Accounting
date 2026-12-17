import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  item: { findMany: vi.fn(), count: vi.fn() },
  vendor: { findMany: vi.fn(), count: vi.fn() },
  inventoryLot: { groupBy: vi.fn() },
  inventoryLedgerEntry: { groupBy: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: mocks }));
vi.mock('@/lib/cors', () => ({ withCors: (r: Response) => r, CORS_HEADERS: {}, corsPreflightResponse: () => new Response(null) }));
import { GET as getItems } from '../items/route';
import { GET as getVendors } from '../vendors/route';

const request = (path: string) => new NextRequest(`http://localhost/api/v1/${path}`, {
  headers: { 'x-org-id': 'org-1', 'x-user-id': 'user-1', 'x-role-type': 'ADMIN' },
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.item.findMany.mockResolvedValue([{ id: 'item-1', reorderPoint: 1 }]);
  mocks.item.count.mockResolvedValue(1);
  // Five received and seven sold leave no positive lot, but a two-unit shortage.
  mocks.inventoryLot.groupBy.mockResolvedValue([{ itemId: 'item-1', _sum: { qtyBalance: 0 } }]);
  mocks.inventoryLedgerEntry.groupBy.mockResolvedValue([{ itemId: 'item-1', _sum: { qtyIn: 5, qtyOut: 7 } }]);
});

describe('catalog quantities and displayed category sorting', () => {
  it('returns the negative ledger quantity for the list and full-list export', async () => {
    const res = await getItems(request('items'));
    expect(res.status).toBe(200);
    expect((await res.json()).data[0].currentStock).toBe(-2);
    expect(mocks.inventoryLedgerEntry.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: 'org-1', itemId: { in: ['item-1'] } },
    }));
  });

  it('filters on net ledger quantity before paging, including reversal quantities', async () => {
    mocks.inventoryLedgerEntry.groupBy.mockResolvedValue([{ itemId: 'item-1', _sum: { qtyIn: 12, qtyOut: 7 } }]);
    const res = await getItems(request('items?stockStatus=in'));
    expect(res.status).toBe(200);
    const pageQuery = mocks.item.findMany.mock.calls[1][0];
    expect(pageQuery.where.id.in).toEqual(['item-1']);
    expect((await res.json()).data[0].currentStock).toBe(5);
  });

  for (const [direction, expected] of [['asc', ['legacy-a', 'related-b']], ['desc', ['legacy-z', 'related-b']]] as const) {
    it(`sorts mixed legacy and related categories across pages (${direction})`, async () => {
      const rows = [
        { id: 'legacy-z', category: 'Zulu', vendorCategory: null },
        { id: 'related-b', category: 'Old name', vendorCategory: { name: 'Bravo' } },
        { id: 'legacy-a', category: 'Alpha', vendorCategory: null },
      ];
      mocks.vendor.count.mockResolvedValue(rows.length);
      mocks.vendor.findMany.mockImplementation(async (query) => query.select ? rows : rows.filter(row => !query.where.id || query.where.id.in.includes(row.id)));
      const res = await getVendors(request(`vendors?sortBy=category&sortDir=${direction}&limit=2&search=vendor`));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data.map((row: { id: string }) => row.id)).toEqual(expected);
      expect(body.total).toBe(3);
      expect(mocks.vendor.findMany.mock.calls[0][0].where).toMatchObject({ organizationId: 'org-1', status: 'ACTIVE', OR: expect.any(Array) });
    });
  }
});
