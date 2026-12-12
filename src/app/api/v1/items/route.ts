import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ApiError, err, ok, listResponse, logAudit, parsePaginationParams, validateForeignKey, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { readScope } from '@/lib/authz-read-scopes';
import { createItemInputSchema } from '@/types/api';
import { postOpeningStockIfNeeded } from '@/lib/inventory-opening';
import { stockStatusOf } from '@/src/utils/inventoryStock';
import { toAccountingDate } from '@/lib/accounting-date';

const ITEM_SORTS: Record<string, (d: SortDirection) => Prisma.ItemOrderByWithRelationInput> = {
  sku: (d: SortDirection) => ({ sku: d }),
  name: (d: SortDirection) => ({ name: d }),
  category: (d: SortDirection) => ({ category: { name: d } }),
};

export const runtime = 'nodejs';

const STOCK_STATUSES = new Set(['in', 'low', 'out']);

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission(readScope('items'), async function GET(req: NextRequest) {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) return err('Unauthenticated', 401);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 20, maxLimit: 100 });
  const type = searchParams.get('type');
  const search = searchParams.get('search');
  const isActive = searchParams.get('isActive');
  const categoryId = searchParams.get('categoryId');
  const where: any = { organizationId: orgId };
  // Transaction pickers omit this parameter and receive active items only. The
  // item master explicitly requests `all` so archived items remain manageable.
  if (isActive !== 'all') where.isActive = isActive ? isActive === 'true' : true;
  if (type) where.type = type;
  if (categoryId) where.categoryId = categoryId;
  if (search) where.OR = [
    { name: { contains: search, mode: 'insensitive' } },
    { sku: { contains: search, mode: 'insensitive' } },
  ];
  // Stock status is derived from on-hand quantity, so resolve the matching ids
  // across the whole filtered catalog before paginating.
  const stockStatus = searchParams.get('stockStatus');
  if (stockStatus && STOCK_STATUSES.has(stockStatus)) {
    const candidates = await prisma.item.findMany({ where, select: { id: true, reorderPoint: true } });
    const candidateIds = candidates.map((i) => i.id);
    const balances = candidateIds.length
      ? await prisma.inventoryLedgerEntry.groupBy({
          by: ['itemId'],
          where: { organizationId: orgId, itemId: { in: candidateIds } },
          _sum: { qtyIn: true, qtyOut: true },
        })
      : [];
    const balanceMap = new Map(balances.map((r) => [r.itemId, Number(r._sum.qtyIn ?? 0) - Number(r._sum.qtyOut ?? 0)]));
    where.id = { in: candidates.filter((item) => stockStatusOf(balanceMap.get(item.id) ?? 0, Number(item.reorderPoint)) === stockStatus).map((item) => item.id) };
  }
  const [data, total] = await Promise.all([
    prisma.item.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: parseSortParams(searchParams, ITEM_SORTS, [{ name: 'asc' }]), include: { category: { select: { id: true, name: true, code: true } } } }),
    prisma.item.count({ where }),
  ]);
  const itemIds = data.map((i) => i.id);
  const stockAgg = itemIds.length
    ? await prisma.inventoryLedgerEntry.groupBy({
        by: ['itemId'],
        where: { organizationId: orgId, itemId: { in: itemIds } },
        _sum: { qtyIn: true, qtyOut: true },
      })
    : [];
  // Shortfall sales have no negative lot. Ledger quantities include those
  // shortages and the offsetting movements written by receipts and reversals.
  const stockMap = new Map(stockAgg.map((r) => [r.itemId, Number(r._sum.qtyIn ?? 0) - Number(r._sum.qtyOut ?? 0)]));
  const enriched = data.map((i) => ({ ...i, currentStock: stockMap.get(i.id) ?? 0 }));
  return listResponse(enriched, total, page, limit);
});

export const POST = withPermission({ module: 'INV_ITEMS', action: 'create' }, async (req: NextRequest) => {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) return err('Unauthenticated', 401);

  const body = await req.json();
  const parsed = createItemInputSchema.safeParse({
    ...body,
    type: typeof body.type === 'string' ? String(body.type).trim().toUpperCase().replace(/[\s-]+/g, '_') : body.type,
  });
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid item payload', 400);

  if (parsed.data.categoryId) {
    await validateForeignKey(prisma.itemCategory, { id: parsed.data.categoryId, organizationId: orgId, isActive: true }, 'Item category not found in organization');
  }
  if (parsed.data.inventoryAccountId) {
    await validateForeignKey(prisma.account, { id: parsed.data.inventoryAccountId, organizationId: orgId, isActive: true, isPostable: true, type: 'ASSET' }, 'Choose an active, postable inventory asset account in this company');
  }
  if (parsed.data.revenueAccountId) {
    await validateForeignKey(prisma.account, { id: parsed.data.revenueAccountId, organizationId: orgId, isActive: true, isPostable: true, type: 'REVENUE' }, 'Choose an active, postable revenue account in this company');
  }
  if (parsed.data.cogsAccountId) {
    await validateForeignKey(prisma.account, { id: parsed.data.cogsAccountId, organizationId: orgId, isActive: true, isPostable: true, type: 'EXPENSE' }, 'Choose an active, postable COGS expense account in this company');
  }

  const itemData: Prisma.ItemUncheckedCreateInput = {
    organizationId: orgId,
    sku: parsed.data.sku,
    name: parsed.data.name,
    type: parsed.data.type,
    unit: parsed.data.unit,
    openingStock: parsed.data.openingStock,
    reorderPoint: parsed.data.reorderPoint,
    isActive: parsed.data.isActive,
  };

  if (parsed.data.categoryId !== undefined) itemData.categoryId = parsed.data.categoryId || null;
  if (parsed.data.purchaseUnit !== undefined) itemData.purchaseUnit = parsed.data.purchaseUnit || null;
  if (parsed.data.purchaseConversionFactor !== undefined) itemData.purchaseConversionFactor = parsed.data.purchaseConversionFactor;
  if (parsed.data.sellUnit !== undefined) itemData.sellUnit = parsed.data.sellUnit || null;
  if (parsed.data.sellConversionFactor !== undefined) itemData.sellConversionFactor = parsed.data.sellConversionFactor;
  if (parsed.data.barcode !== undefined) itemData.barcode = parsed.data.barcode?.trim() || null;
  if (parsed.data.description !== undefined) itemData.description = parsed.data.description?.trim() || null;
  if (parsed.data.weight !== undefined) itemData.weight = parsed.data.weight;
  if (parsed.data.cost !== undefined || parsed.data.costPrice !== undefined) itemData.costPrice = parsed.data.costPrice ?? parsed.data.cost;
  if (parsed.data.price !== undefined || parsed.data.sellingPrice !== undefined) itemData.sellingPrice = parsed.data.sellingPrice ?? parsed.data.price;
  if (parsed.data.inventoryAccountId !== undefined) itemData.inventoryAccountId = parsed.data.inventoryAccountId || null;
  if (parsed.data.revenueAccountId !== undefined) itemData.revenueAccountId = parsed.data.revenueAccountId || null;
  if (parsed.data.cogsAccountId !== undefined) itemData.cogsAccountId = parsed.data.cogsAccountId || null;

  let item;
  try {
    item = await prisma.$transaction(async (tx) => {
      const created = await tx.item.create({
        data: itemData,
        include: { category: { select: { id: true, name: true, code: true } } },
      });
      // Post opening stock as a real cost layer + opening journal entry so the
      // inventory asset and on-hand quantity agree from day one.
      await postOpeningStockIfNeeded(tx, orgId, created.id, toAccountingDate());
      return created;
    });
  } catch (error) {
    if (error instanceof ApiError) return err(error.message, error.status);
    throw error;
  }
  logAudit({ orgId: orgId!, actorId: req.headers.get('x-user-id'), entityType: 'Item', entityId: item.id, action: 'CREATE', payload: { name: item.name } });
  return ok(item, 201);
});
