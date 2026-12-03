import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';

vi.mock('@/lib/prisma', () => ({ prisma: {
  organization: { findUnique: vi.fn() },
  userOrganization: { findFirst: vi.fn() },
  item: { findFirst: vi.fn() },
  warehouse: { findMany: vi.fn(), create: vi.fn() },
  inventoryLedgerEntry: { groupBy: vi.fn() },
  auditLog: { create: vi.fn().mockResolvedValue({}) },
} }));

import { prisma } from '@/lib/prisma';
import { GET } from '../inventory/item-per-warehouse/route';
import { POST } from '../warehouses/route';

function balancesRequest(query = 'itemId=item-a&asOfDate=2026-12-03', role = 'ADMIN') {
  return new NextRequest(`http://localhost/api/v1/inventory/item-per-warehouse?${query}`, {
    headers: { 'x-org-id': 'org-a', 'x-user-id': 'user-a', 'x-role-type': role },
  });
}

const createRequest = () => new NextRequest('http://localhost/api/v1/warehouses', {
  method: 'POST',
  headers: { 'x-org-id': 'org-a', 'x-user-id': 'user-a', 'x-role-type': 'ADMIN', 'content-type': 'application/json' },
  body: JSON.stringify({ organizationId: 'other-org', code: ' wh-01 ', name: ' West ', description: ' Returns area ', contactName: ' Alex ', address: ' West Road ' }),
});

const item = { id: 'item-a', sku: '0007', name: 'Soap', unit: 'PCS' };
const main = { id: 'wh-a', code: 'MAIN', name: 'Main', address: 'Main Road' };
const spare = { id: 'wh-b', code: 'SPARE', name: 'Spare', address: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({ features: { multiWarehouse: true } } as never);
  vi.mocked(prisma.item.findFirst).mockResolvedValue(item as never);
  vi.mocked(prisma.warehouse.findMany).mockResolvedValue([main, spare] as never);
  vi.mocked(prisma.warehouse.create).mockResolvedValue(main as never);
});

describe('Multiple Warehouses', () => {
  it('keeps legacy companies opted out until they enable the feature', async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ features: { itemCategories: true } } as never);
    expect((await GET(balancesRequest(), undefined)).status).toBe(403);
    expect((await POST(createRequest(), undefined)).status).toBe(403);
    expect(prisma.item.findFirst).not.toHaveBeenCalled();
    expect(prisma.warehouse.create).not.toHaveBeenCalled();
  });

  it('saves setup details under the authenticated company', async () => {
    expect((await POST(createRequest(), undefined)).status).toBe(201);
    expect(prisma.warehouse.create).toHaveBeenCalledWith({ data: {
      organizationId: 'org-a', code: 'WH-01', name: 'West',
      description: 'Returns area', contactName: 'Alex', address: 'West Road',
    } });
  });

  it('returns signed on-hand balances by location through the Jakarta business date', async () => {
    vi.mocked(prisma.inventoryLedgerEntry.groupBy).mockResolvedValue([
      { warehouseId: main.id, _sum: { qtyIn: new Prisma.Decimal('4.3751'), qtyOut: new Prisma.Decimal('1.1250') } },
      { warehouseId: null, _sum: { qtyIn: null, qtyOut: new Prisma.Decimal('2') } },
    ] as never);
    const response = await GET(balancesRequest(), undefined);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ item, rows: [
      { warehouse: main, quantity: '3.2501' }, { warehouse: spare, quantity: '0.0000' },
      { warehouse: null, quantity: '-2.0000' },
    ] });
    expect(prisma.item.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'item-a', organizationId: 'org-a' } }));
    expect(prisma.warehouse.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a' } }));
    expect(prisma.inventoryLedgerEntry.groupBy).toHaveBeenCalledWith({
      by: ['warehouseId'], where: { organizationId: 'org-a', itemId: 'item-a', date: { lte: new Date('2026-12-03T16:59:59.999Z') } },
      _sum: { qtyIn: true, qtyOut: true },
    });
  });

  it('rejects invalid dates, unavailable items and callers without inventory access', async () => {
    expect((await GET(balancesRequest('itemId=item-a&asOfDate=2026-02-30'), undefined)).status).toBe(400);
    vi.mocked(prisma.item.findFirst).mockResolvedValue(null);
    expect((await GET(balancesRequest(), undefined)).status).toBe(404);
    vi.mocked(prisma.userOrganization.findFirst).mockResolvedValue(null);
    expect((await GET(balancesRequest(undefined, 'STAFF'), undefined)).status).toBe(403);
    expect(prisma.inventoryLedgerEntry.groupBy).not.toHaveBeenCalled();
  });
});
