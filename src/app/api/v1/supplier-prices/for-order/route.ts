import type { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { err, ok, requireOrg } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';
import { prisma } from '@/lib/prisma';
import { supplierPriceDate } from '@/lib/supplier-prices';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AP_POS', action: 'view' }, async (req: NextRequest) => {
  const orgId = requireOrg(req);
  const { searchParams } = req.nextUrl;
  const vendorId = searchParams.get('vendorId');
  const date = supplierPriceDate.safeParse(searchParams.get('date'));
  if (!vendorId || !date.success) return err('Supplier and order date are required.', 400);

  // DISTINCT ON keeps only the latest price for each item and unit as of the PO date.
  const prices = await prisma.$queryRaw<Array<{ itemId: string; unit: string; price: Prisma.Decimal }>>`
    SELECT DISTINCT ON ("itemId", "unit") "itemId", "unit", "price"
    FROM "SupplierPrice"
    WHERE "organizationId" = ${orgId} AND "vendorId" = ${vendorId} AND "effectiveDate" <= ${date.data}::date
    ORDER BY "itemId", "unit", "effectiveDate" DESC
  `;
  return ok(prices.map((price) => ({ ...price, price: price.price.toNumber() })));
});
