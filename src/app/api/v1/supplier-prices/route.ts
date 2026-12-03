import type { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { err, listResponse, logAuditTx, ok, parsePaginationParams, requireAuth, requireOrg } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';
import { prisma } from '@/lib/prisma';
import { createSupplierPriceInput, supplierPriceDate, supplierPriceUnit } from '@/lib/supplier-prices';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AP_VENDORS', action: 'view' }, async (req: NextRequest) => {
  const organizationId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req);
  const vendorId = searchParams.get('vendorId') || undefined;
  const date = searchParams.get('effectiveDate');
  if (date && !supplierPriceDate.safeParse(date).success) return err('Invalid effective date.', 400);

  const search = searchParams.get('search')?.trim();
  const match = search ? { contains: search, mode: 'insensitive' as const } : undefined;
  const where: Prisma.SupplierPriceWhereInput = {
    organizationId,
    vendorId,
    ...(date && { effectiveDate: new Date(date) }),
    ...(match && { item: { OR: [{ name: match }, { sku: match }] } }),
  };
  const [records, total] = await Promise.all([
    prisma.supplierPrice.findMany({
      where,
      select: {
        id: true, vendorId: true, itemId: true, unit: true, effectiveDate: true, price: true, notes: true,
        vendor: { select: { name: true, code: true } }, item: { select: { name: true, sku: true } },
      },
      orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.supplierPrice.count({ where }),
  ]);

  return listResponse(records.map((record) => ({
    ...record,
    effectiveDate: record.effectiveDate.toISOString().slice(0, 10),
  })), total, page, limit);
});

export const POST = withPermission({ module: 'AP_VENDORS', action: 'create' }, async (req: NextRequest) => {
  const { orgId: organizationId, userId } = requireAuth(req);
  const parsed = createSupplierPriceInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return err(parsed.error.issues[0].message, 400);
  const { vendorId, itemId, effectiveDate, price, notes } = parsed.data;

  try {
    return await prisma.$transaction(async (tx) => {
      const [vendor, item] = await Promise.all([
        tx.vendor.findFirst({ where: { id: vendorId, organizationId, status: 'ACTIVE' }, select: { id: true } }),
        tx.item.findFirst({ where: { id: itemId, organizationId, isActive: true }, select: { unit: true } }),
      ]);
      if (!vendor || !item) return err('Select an active supplier and item from this company.', 404);

      const data = {
        organizationId, vendorId, itemId, unit: supplierPriceUnit(item.unit),
        effectiveDate: new Date(effectiveDate), price, notes: notes || null,
      };
      const record = await tx.supplierPrice.create({ data, select: { id: true } });
      await logAuditTx(tx, {
        orgId: organizationId, actorId: userId, entityType: 'SupplierPrice', entityId: record.id,
        action: 'CREATE', payload: { vendorId, itemId, unit: data.unit, effectiveDate, price, notes: data.notes },
      });
      return ok(record, 201);
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return err('A price already exists for this supplier, item, unit and effective date. Edit that entry to correct it.', 409);
    }
    throw error;
  }
});
