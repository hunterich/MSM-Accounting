import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { requireOrg, err, ok, listResponse, nextNumber, parsePaginationParams, validateForeignKey, logAuditTx, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { withPermission, canOverrideTransactionDate } from '@/lib/authz';
import { stockAdjustmentInputSchema } from '@/types/api';
import { lockInventoryItems } from '@/lib/inventory-costing';
import { postStockAdjustmentToLedger } from '@/lib/stock-adjustment-posting';
import { routeForApproval } from '@/lib/approval/engine';
import { assertDocumentOffsetAccounts } from '@/lib/document-offset-accounts';
import { assertStockAdjustmentOffsetsNotInventory } from '@/lib/stock-adjustment-offset-guard';

const ADJUSTMENT_SORTS: Record<string, (d: SortDirection) => Prisma.StockAdjustmentOrderByWithRelationInput> = {
  id: (d: SortDirection) => ({ number: d }),
  date: (d: SortDirection) => ({ date: d }),
};

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'INV_ADJ', action: 'view' }, async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 20, maxLimit: 100 });
  const where: any = { organizationId: orgId };
  const search = searchParams.get('search');
  const status = searchParams.get('status');
  const type = searchParams.get('type');
  const dateFrom = searchParams.get('dateFrom');
  const dateTo = searchParams.get('dateTo');
  if (status) where.status = status;
  if (type) where.type = type;
  if (search) where.OR = [
    { number: { contains: search, mode: 'insensitive' } },
    { reason: { contains: search, mode: 'insensitive' } },
  ];
  if (dateFrom || dateTo) where.date = {
    ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
    ...(dateTo ? { lt: new Date(new Date(dateTo).getTime() + 86400000) } : {}),
  };
  const [data, total] = await Promise.all([
    prisma.stockAdjustment.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: parseSortParams(searchParams, ADJUSTMENT_SORTS, [{ date: 'desc' }, { id: 'desc' }]),
      include: {
        lines: {
          include: { item: { select: { id: true, name: true, sku: true } } },
        },
      },
    }),
    prisma.stockAdjustment.count({ where }),
  ]);
  return listResponse(data, total, page, limit);
});

export const POST = withPermission({ module: 'INV_ADJ', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);

  // SETTINGS/edit doubles as the right to post outside the transaction-date
  // window: it is the right that edits the window, so it cannot be withheld here.
  const dateOverride = { overrideDateRestriction: await canOverrideTransactionDate(req) };
  const userId = req.headers.get('x-user-id');
  if (!userId) return err('Unauthenticated', 401);
  const body = await req.json();
  const parsed = stockAdjustmentInputSchema.safeParse({
    ...body,
    organizationId: orgId,
  });
  if (!parsed.success) {
    return err(parsed.error.issues[0]?.message || 'Invalid stock adjustment payload', 400);
  }
  const { lines, date, type, reason, notes, warehouseId, status } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    await assertDocumentOffsetAccounts(tx, orgId, lines.map(line => line.accountId));
    if (warehouseId) {
      await validateForeignKey(tx.warehouse, { id: warehouseId, organizationId: orgId }, 'Warehouse not found in organization');
    }
    for (const line of lines) {
      // Inactive items remain adjustable so residual stock can be written down.
      await validateForeignKey(tx.item, { id: line.itemId, organizationId: orgId }, 'Item not found in organization');
    }
    await assertStockAdjustmentOffsetsNotInventory(tx, orgId, lines.map(line => line.accountId));

    // Stock-count posting also holds item locks while allocating ADJ numbers.
    // Use that order here so direct posting cannot take the opposite order.
    await lockInventoryItems(tx, orgId, lines.map(line => line.itemId));
    const number = await nextNumber(tx, 'StockAdjustment', 'number', 'ADJ', orgId);
    const adj = await tx.stockAdjustment.create({
      data: {
        organizationId: orgId,
        number,
        date: new Date(date),
        type,
        reason,
        notes: notes ?? null,
        warehouseId: warehouseId ?? null,
        postsLineAccounts: true,
        status,
      },
    });

    if (lines.length > 0) {
      await tx.stockAdjustmentLine.createMany({
        data: lines.map((l, idx: number) => ({
          stockAdjustmentId: adj.id,
          lineNo: l.lineNo ?? idx + 1,
          itemId: l.itemId,
          accountId: l.accountId ?? null,
          oldQty: l.oldQty,
          newQty: l.newQty,
          qtyDiff: l.qtyDiff ?? (Number(l.newQty) - Number(l.oldQty)),
          unitCost: l.unitCost,
          totalValue: l.totalValue ?? ((Number(l.newQty) - Number(l.oldQty)) * Number(l.unitCost)),
        })),
      });
    }

    // Approval gate: a live (non-DRAFT) adjustment must route regardless of line
    // count. The input schema permits status:'APPROVED' with empty lines, so
    // gating on `lines.length > 0` would let such a doc go live unrouted — a
    // status-only approval bypass (GL impact is zero, but the state is wrong).
    let routed = false;
    if (adj.status !== 'DRAFT') {
      routed = await routeForApproval(tx, {
        orgId,
        userId,
        documentType: 'STOCK_ADJUSTMENT',
        documentId: adj.id,
      });
      if (routed) {
        // HELD for approval: stamp PENDING_APPROVAL and write NO ledger/GL.
        await tx.stockAdjustment.update({
          where: { id: adj.id },
          data: { status: 'PENDING_APPROVAL', updatedAt: new Date() },
        });
      }
    }

    // Post the perpetual inventory ledger + balancing GL entry only when the
    // adjustment is LIVE (APPROVED) and was not held for approval. A DRAFT must
    // post nothing — it is a work-in-progress document with no GL impact; it
    // posts later when approved/finalised. (PENDING_APPROVAL likewise waits.)
    // An empty-lines adjustment posts nothing either way. Shared with the
    // integration tests via lib/stock-adjustment-posting.ts.
    if (adj.status === 'APPROVED' && !routed && lines.length > 0) {
      await postStockAdjustmentToLedger(tx, orgId, {
        id: adj.id,
        number: adj.number,
        date: new Date(date),
        warehouseId: warehouseId ?? null,
        postsLineAccounts: true,
        lines,
      }, dateOverride);
    }

    const saved = await tx.stockAdjustment.findUnique({
      where: { id: adj.id },
      include: {
        lines: {
          include: { item: { select: { id: true, name: true, sku: true } } },
        },
      },
    });
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'StockAdjustment', entityId: saved!.id, action: 'CREATE', payload: { number: saved!.number } });
    return saved;
  });

  return ok(result, 201);
});
