/**
 * Stock Card report: every inventory movement of one item in a period, in
 * posting order, with the running quantity and value after each movement.
 *
 * Built from the same inventory ledger as Stock Movement and Stock Valuation:
 * the opening line equals Stock Valuation the day before `dateFrom`, and the
 * closing line equals Stock Movement's closing for the same item, period and
 * warehouse scope. Reversal rows (voids, corrections) stay on the card, as they
 * do in those reports, labelled with the document they undo.
 */
import type { InventoryDocumentType, Prisma } from '@prisma/client';
import { ApiError } from './errors';
import { asMoney, toNumber } from './money';
import { computeLedgerValuation } from './inventory-valuation';

type Reader = Pick<
  Prisma.TransactionClient,
  | 'inventoryLedgerEntry' | 'item' | 'warehouse'
  | 'salesInvoice' | 'bill' | 'salesReturn' | 'purchaseReturn' | 'stockAdjustment'
>;

/** Longest card returned in one response; a longer one is cut and flagged. */
export const STOCK_CARD_ROW_LIMIT = 10000;

export interface StockCardRow {
  id: string;
  date: string;
  documentType: InventoryDocumentType;
  /** Plain label of the movement, e.g. "Sales invoice" or "Void / correction". */
  typeLabel: string;
  documentNumber: string | null;
  party: string | null;
  warehouseName: string | null;
  qtyIn: number;
  qtyOut: number;
  unitCost: number;
  valueChange: number;
  balanceQty: number;
  balanceValue: number;
}

export interface StockCardData {
  item: { id: string; sku: string; name: string; unit: string; isActive: boolean };
  opening: { qty: number; value: number };
  rows: StockCardRow[];
  totals: { qtyIn: number; qtyOut: number; valueChange: number };
  closing: { qty: number; value: number };
  truncated: boolean;
}

const TYPE_LABEL: Record<InventoryDocumentType, string> = {
  OPENING: 'Opening stock',
  PURCHASE: 'Purchase',
  SALES: 'Sales invoice',
  SALES_RETURN: 'Sales return',
  PURCHASE_RETURN: 'Purchase return',
  ADJUSTMENT: 'Stock adjustment',
  TRANSFER: 'Transfer',
  SHORTFALL_SETTLEMENT: 'Cost settlement',
};

const qty = (value: number) => Math.round(value * 10000) / 10000;

interface DocRef { kind: InventoryDocumentType; number: string; party: string | null; voidedAdjustmentDate?: Date }

/**
 * Number and party of each source document. A ledger row's documentId points at
 * the document that moved the stock; reversal rows are tagged ADJUSTMENT but
 * carry the id of the document they undo, so every table is checked by id.
 */
async function resolveDocuments(db: Reader, orgId: string, ids: string[]): Promise<Map<string, DocRef>> {
  const refs = new Map<string, DocRef>();
  if (!ids.length) return refs;
  const where = { organizationId: orgId, id: { in: ids } };
  const [invoices, bills, salesReturns, purchaseReturns, adjustments] = await Promise.all([
    db.salesInvoice.findMany({ where, select: { id: true, number: true, customer: { select: { name: true } } } }),
    db.bill.findMany({ where, select: { id: true, number: true, vendor: { select: { name: true } } } }),
    db.salesReturn.findMany({ where, select: { id: true, number: true, customer: { select: { name: true } } } }),
    db.purchaseReturn.findMany({ where, select: { id: true, number: true, vendor: { select: { name: true } } } }),
    db.stockAdjustment.findMany({ where, select: { id: true, number: true, reason: true, status: true, date: true } }),
  ]);
  for (const d of invoices) refs.set(d.id, { kind: 'SALES', number: d.number, party: d.customer?.name ?? null });
  for (const d of bills) refs.set(d.id, { kind: 'PURCHASE', number: d.number, party: d.vendor?.name ?? null });
  for (const d of salesReturns) refs.set(d.id, { kind: 'SALES_RETURN', number: d.number, party: d.customer?.name ?? null });
  for (const d of purchaseReturns) refs.set(d.id, { kind: 'PURCHASE_RETURN', number: d.number, party: d.vendor?.name ?? null });
  for (const d of adjustments) {
    refs.set(d.id, { kind: 'ADJUSTMENT', number: d.number, party: d.reason || null, ...(d.status === 'VOID' ? { voidedAdjustmentDate: d.date } : {}) });
  }
  return refs;
}

export async function readStockCard(
  db: Reader,
  orgId: string,
  opts: { itemId: string; dateFrom: Date; dateTo: Date; warehouseId?: string | null },
): Promise<StockCardData> {
  const item = await db.item.findFirst({
    where: { organizationId: orgId, id: opts.itemId },
    select: { id: true, sku: true, name: true, unit: true, isActive: true },
  });
  if (!item) throw new ApiError('Item not found', 404);

  const openingMap = await computeLedgerValuation(db, orgId, {
    itemIds: [item.id],
    warehouseId: opts.warehouseId ?? null,
    asOfDate: new Date(opts.dateFrom.getTime() - 1),
  });
  const opening = openingMap.get(item.id);
  const openingQty = opening?.totalQty ?? 0;
  const openingValue = opening?.totalValue ?? 0;

  const where: Prisma.InventoryLedgerEntryWhereInput = {
    organizationId: orgId,
    itemId: item.id,
    date: { gte: opts.dateFrom, lte: opts.dateTo },
  };
  if (opts.warehouseId) where.warehouseId = opts.warehouseId;

  // Totals come from the whole range even when the listed rows are cut, so the
  // closing line always agrees with Stock Movement.
  const [entries, sums] = await Promise.all([
    db.inventoryLedgerEntry.findMany({
      where,
      orderBy: [{ date: 'asc' }, { postingSequence: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: STOCK_CARD_ROW_LIMIT + 1,
      select: {
        id: true, date: true, documentType: true, documentId: true, warehouseId: true,
        qtyIn: true, qtyOut: true, unitCost: true, valueChange: true,
      },
    }),
    db.inventoryLedgerEntry.aggregate({ where, _sum: { qtyIn: true, qtyOut: true, valueChange: true } }),
  ]);
  const truncated = entries.length > STOCK_CARD_ROW_LIMIT;
  const listed = truncated ? entries.slice(0, STOCK_CARD_ROW_LIMIT) : entries;

  const warehouseIds = [...new Set(listed.flatMap(e => (e.warehouseId ? [e.warehouseId] : [])))];
  const [docs, warehouses] = await Promise.all([
    resolveDocuments(db, orgId, [...new Set(listed.map(e => e.documentId))]),
    warehouseIds.length
      ? db.warehouse.findMany({ where: { organizationId: orgId, id: { in: warehouseIds } }, select: { id: true, name: true } })
      : Promise.resolve([] as { id: string; name: string }[]),
  ]);
  const warehouseName = new Map(warehouses.map(w => [w.id, w.name]));

  let runQty = openingQty;
  let runValue = openingValue;
  const rows: StockCardRow[] = listed.map((e) => {
    const qtyIn = qty(toNumber(e.qtyIn));
    const qtyOut = qty(toNumber(e.qtyOut));
    const valueChange = asMoney(toNumber(e.valueChange));
    runQty = qty(runQty + qtyIn - qtyOut);
    runValue = asMoney(runValue + valueChange);
    const doc = docs.get(e.documentId);
    // An ADJUSTMENT row pointing at a non-adjustment document undoes that document.
    const isReversal = e.documentType === 'ADJUSTMENT' && !!doc && doc.kind !== 'ADJUSTMENT';
    // A voided adjustment's own rows carry its date; the rows its void posted carry the void date.
    const isAdjustmentVoid = !!doc?.voidedAdjustmentDate && e.date.getTime() !== doc.voidedAdjustmentDate.getTime();
    return {
      id: e.id,
      date: e.date.toISOString(),
      documentType: e.documentType,
      typeLabel: isReversal ? `Void / correction of ${TYPE_LABEL[doc!.kind].toLowerCase()}`
        : isAdjustmentVoid ? 'Void of stock adjustment' : TYPE_LABEL[e.documentType],
      documentNumber: doc?.number ?? null,
      party: doc?.party ?? null,
      warehouseName: e.warehouseId ? (warehouseName.get(e.warehouseId) ?? null) : null,
      qtyIn,
      qtyOut,
      unitCost: toNumber(e.unitCost),
      valueChange,
      balanceQty: runQty,
      balanceValue: runValue,
    };
  });

  const totals = {
    qtyIn: qty(toNumber(sums._sum.qtyIn)),
    qtyOut: qty(toNumber(sums._sum.qtyOut)),
    valueChange: asMoney(toNumber(sums._sum.valueChange)),
  };
  return {
    item,
    opening: { qty: openingQty, value: openingValue },
    rows,
    totals,
    closing: {
      qty: qty(openingQty + totals.qtyIn - totals.qtyOut),
      value: asMoney(openingValue + totals.valueChange),
    },
    truncated,
  };
}
