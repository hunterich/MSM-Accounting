import { Prisma } from '@prisma/client';
// PurchaseOrder: number, vendorId, date, expectedDate, status (PurchaseOrderStatus), totalAmount
// PurchaseOrderStatus: DRAFT | APPROVED | PARTIAL_RECEIVED | CLOSED | CANCELLED
// PurchaseOrderLine: purchaseOrderId, lineNo, description, quantity, unit, price, lineTotal
// Unique: @@unique([organizationId, number])
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ApiError, listResponse, logAudit, nextNumber, ok, parsePaginationParams, requireOrg, validateForeignKey, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { purchaseOrderInputSchema } from '@/types/api';
import { withPermission } from '@/lib/authz';
import { routeForApproval } from '@/lib/approval/engine';
import { assertItemsActive } from '@/lib/item-availability';
import { normalizePurchasePolicy } from '@/lib/organization/settings-config';
import { resolveAutoCloseOptions } from '@/lib/purchase-order-auto-close-config';
import { calculateBillAmounts, normalizeBillLineAmounts } from '@/lib/bill-totals';

const PO_SORTS: Record<string, (d: SortDirection) => Prisma.PurchaseOrderOrderByWithRelationInput> = {
  id: (d: SortDirection) => ({ number: d }),
  vendorName: (d: SortDirection) => ({ vendor: { name: d } }),
  date: (d: SortDirection) => ({ date: d }),
  expectedDate: (d: SortDirection) => ({ expectedDate: { sort: d, nulls: 'last' } }),
};

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AP_POS', action: 'view' }, async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 20, maxLimit: 100 });
  const status = searchParams.get('status');
  const search = searchParams.get('search');
  const dateFrom = searchParams.get('dateFrom');
  const dateTo = searchParams.get('dateTo');
  const vendorId = searchParams.get('vendorId');

  const where: any = { organizationId: orgId };
  if (status) {
    // Comma-separated (each value checked by validateListFilters), so the
    // receiving screen can ask for every receivable PO in one paged query.
    const statuses = status.split(',');
    where.status = statuses.length === 1 ? statuses[0] : { in: statuses };
  }
  if (search) where.OR = [
    { number: { contains: search, mode: 'insensitive' } },
    { vendor: { name: { contains: search, mode: 'insensitive' } } },
  ];
  if (dateFrom || dateTo) {
    where.date = {
      ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
      ...(dateTo   ? { lt: new Date(new Date(dateTo).getTime() + 86400000) } : {}),
    };
  }
  if (vendorId) where.vendorId = vendorId;

  const [data, total] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where, skip: (page - 1) * limit, take: limit,
      orderBy: parseSortParams(searchParams, PO_SORTS, [{ date: 'desc' }, { id: 'desc' }]),
      include: { vendor: { select: { id: true, name: true, code: true } }, lines: true },
    }),
    prisma.purchaseOrder.count({ where }),
  ]);

  return listResponse(data, total, page, limit);
});

export const POST = withPermission({ module: 'AP_POS', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);
  const body = await req.json();
  const parsed = purchaseOrderInputSchema.safeParse({
    ...body,
    organizationId: orgId,
  });
  if (!parsed.success) {
    throw new ApiError(parsed.error.issues[0]?.message || 'Invalid purchase order payload', 400);
  }
  const { lines, charges, number: manualNumber, ...header } = parsed.data;
  const orderLines = lines.map(({ quantity, price, discountPct, taxable, ...line }, index) => ({
    lineNo: line.lineNo ?? index + 1,
    itemId: line.itemId || null,
    accountId: line.accountId || null,
    description: line.description,
    unit: line.unit,
    taxable,
    ...normalizeBillLineAmounts({ quantity, price, discountPct }),
  }));
  const { subtotal, taxAmount, totalAmount } = calculateBillAmounts({ ...header, lines: orderLines, charges });

  const po = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: orgId }, select: { purchasePolicy: true } });
    const autoClose = resolveAutoCloseOptions(normalizePurchasePolicy(org?.purchasePolicy), header);
    await validateForeignKey(tx.vendor, { id: header.vendorId, organizationId: orgId }, 'Vendor not found in organization');
    await assertItemsActive(tx, orgId, (lines ?? []).map((line) => line.itemId));
    // Allocate the number INSIDE the transaction with `tx` so its advisory lock
    // stays held until the insert commits (calling it on the base `prisma`
    // client releases the lock before the insert → spurious 409s under load).
    // "Manual" on the form sends the typed number; a duplicate fails the
    // (organizationId, number) unique constraint → 409.
    if (manualNumber) {
      const taken = await tx.purchaseOrder.findFirst({ where: { organizationId: orgId, number: manualNumber }, select: { id: true } });
      if (taken) throw new ApiError(`PO number ${manualNumber} is already used`, 409);
    }
    const number = manualNumber || await nextNumber(tx, 'PurchaseOrder', 'number', 'PO', orgId);
    const created = await tx.purchaseOrder.create({
      data: {
        ...header,
        subtotal, taxAmount, totalAmount,
        ...autoClose,
        // The schema validates YYYY-MM-DD strings; Prisma's DateTime needs a Date.
        date: new Date(header.date),
        expectedDate: header.expectedDate ? new Date(header.expectedDate) : null,
        organizationId: orgId,
        number,
      },
    });
    if (orderLines.length > 0) {
      await tx.purchaseOrderLine.createMany({
        data: orderLines.map(line => ({ purchaseOrderId: created.id, ...line })),
      });
    }
    if (charges && charges.length > 0) {
      await tx.purchaseOrderCharge.createMany({
        data: charges.map((c: any, idx: number) => ({
          purchaseOrderId: created.id,
          lineNo: c.lineNo ?? idx + 1,
          label: c.label,
          accountId: c.accountId || null,
          amount: c.amount ?? 0,
          taxRate: c.taxRate ?? 0,
        })),
      });
    }
    // Gate create-as-APPROVED through the approval engine, as the edit route
    // does for DRAFT → APPROVED: when approval is required, hold the new PO at
    // PENDING_APPROVAL instead of saving it approved.
    if (created.status === 'APPROVED') {
      const userId = req.headers.get('x-user-id');
      if (!userId) throw new ApiError('Unauthenticated', 401);
      const routed = await routeForApproval(tx, {
        orgId, userId, documentType: 'PURCHASE_ORDER', documentId: created.id,
      });
      if (routed) {
        await tx.purchaseOrder.update({
          where: { id: created.id },
          data: { status: 'PENDING_APPROVAL', updatedAt: new Date() },
        });
      }
    }
    return tx.purchaseOrder.findUnique({
      where: { id: created.id },
      include: { vendor: true, lines: true, charges: true },
    });
  });

  logAudit({ orgId, actorId: req.headers.get('x-user-id'), entityType: 'PurchaseOrder', entityId: po!.id, action: 'CREATE', payload: { number: po!.number } });
  return ok(po, 201);
});
