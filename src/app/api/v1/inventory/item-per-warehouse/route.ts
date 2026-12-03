import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { corsPreflightResponse } from '@/lib/cors';
import { err, ok, requireOrg } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { prisma } from '@/lib/prisma';
import { reportDate } from '@/lib/subledger-history';
import { requireMultipleWarehouses } from '@/lib/warehouse-access';

export const runtime = 'nodejs';

export function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'INV_ITEMS', action: 'view' }, async function GET(req: NextRequest) {
  const organizationId = requireOrg(req);
  await requireMultipleWarehouses(prisma, organizationId);
  const itemId = req.nextUrl.searchParams.get('itemId')?.trim();
  if (!itemId) return err('Select an item to view its warehouse balances.', 400);

  let through: Date;
  try {
    through = reportDate(req.nextUrl.searchParams.get('asOfDate'), true);
  } catch {
    return err('Enter a valid as-of date.', 400);
  }

  const item = await prisma.item.findFirst({
    where: { id: itemId, organizationId },
    select: { id: true, sku: true, name: true, unit: true },
  });
  if (!item) return err('Item not found.', 404);

  const [warehouses, balances] = await Promise.all([
    prisma.warehouse.findMany({
      where: { organizationId },
      select: { id: true, code: true, name: true, address: true },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
    }),
    prisma.inventoryLedgerEntry.groupBy({
      by: ['warehouseId'],
      where: { organizationId, itemId, date: { lte: through } },
      // Dated reversing entries are part of the balance, just like the original postings.
      _sum: { qtyIn: true, qtyOut: true },
    }),
  ]);

  const byWarehouse = new Map(balances.map(({ warehouseId, _sum }) => [
    warehouseId, new Prisma.Decimal(_sum.qtyIn ?? 0).minus(_sum.qtyOut ?? 0),
  ]));
  const rows = warehouses.map((warehouse) => ({
    warehouse,
    quantity: byWarehouse.get(warehouse.id)?.toFixed(4) ?? '0.0000',
  }));
  const unassigned = byWarehouse.get(null);
  return ok({
    item,
    rows: unassigned
      ? [...rows, { warehouse: null, quantity: unassigned.toFixed(4) }]
      : rows,
  });
});
