/**
 * Regression: inventory valuation REPORTING must reconcile with the GL inventory
 * account under weighted-average costing.
 *
 * Finding 5b — the valuation report summed open cost layers
 * (`qtyBalance × unitCost`). Under WA the layers keep their original per-layer
 * costs while the ledger/GL relieve consumption at the blended rate, so lot-sum
 * differed from GL before separate carrying values were introduced. Reporting
 * still derives value from the same
 * immutable ledger the GL is posted from (`computeLedgerValuation`), so the
 * report reconciles to GL by construction for both FIFO and WA.
 *
 * Run with:  npm run test:int -- inventory-valuation-reconciliation
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { computeLedgerValuation } from '../../inventory-valuation';
import { postStockAdjustmentToLedger } from '../../stock-adjustment-posting';
import { postBillToLedger } from '../../bill-posting';
import { GET as getValuation } from '@/src/app/api/v1/inventory/valuation/route';
import {
  prisma,
  createTestOrg,
  createVendor,
  createItem,
  accountBalance,
  inventoryLedgerValue,
  inventoryLotValue,
  cleanupOrg,
  disconnect,
  type TestOrg,
} from './harness';

afterAll(async () => {
  await disconnect();
});

const DATE_A = new Date('2026-03-18T00:00:00.000Z');
const DATE_B = new Date('2026-03-19T00:00:00.000Z');
const DATE_C = new Date('2026-03-20T00:00:00.000Z');

let billSeq = 0;
async function receiveStock(org: TestOrg, itemId: string, qty: number, unitCost: number, date: Date) {
  billSeq += 1;
  const vendorId = await createVendor(org.orgId);
  const bill = await prisma.bill.create({
    data: { organizationId: org.orgId, number: `BILL-${billSeq}-${randomUUID().slice(0, 6)}`, vendorId, issueDate: date, status: 'OPEN' },
    select: { id: true, number: true },
  });
  await prisma.$transaction((tx) =>
    postBillToLedger(tx, org.orgId, {
      id: bill.id, number: bill.number, issueDate: date, apAccountId: null,
      taxable: false, taxInclusive: false, taxRate: 0,
      lines: [{ id: 'l1', itemId, quantity: qty, price: unitCost, lineTotal: qty * unitCost, purchaseOrderLineId: null }],
    }),
  );
}

function makeGet(orgId: string): NextRequest {
  return new NextRequest(new URL('/api/v1/inventory/valuation', 'http://localhost'), {
    method: 'GET',
    headers: new Headers({
      'x-org-id': orgId,
      'x-user-id': `valuation-reader-${randomUUID()}`,
      'x-role-type': 'ADMIN',
    }),
  });
}

describe('inventory valuation reconciles to GL (weighted-average)', () => {
  for (const costingMethod of ['FIFO', 'WEIGHTED_AVERAGE'] as const) {
    it(`${costingMethod}: historical valuation matches the dated GL after stock is exhausted and item deactivated`, async () => {
      const org = await createTestOrg({ costingMethod });
      try {
        const itemId = await createItem(org.orgId, 1000);
        await receiveStock(org, itemId, 5, 1000, DATE_A);
        await receiveStock(org, itemId, 5, 1200, DATE_B);
        await prisma.$transaction(tx => postStockAdjustmentToLedger(tx, org.orgId, {
          id: `adj-${randomUUID()}`, number: 'EXHAUST', date: DATE_C, warehouseId: null,
          lines: [{ itemId, oldQty: 10, newQty: 0, unitCost: 9999 }],
        }));
        await prisma.item.update({ where: { id: itemId }, data: { isActive: false } });
        for (const [day, expected] of [['2026-03-18', 5000], ['2026-03-19', 11000], ['2026-03-20', 0]] as const) {
          const req = makeGet(org.orgId);
          const url = new URL(req.url);
          url.searchParams.set('asOfDate', day);
          const body = await (await getValuation(new NextRequest(url, { headers: req.headers }))).json();
          expect(body.summary.totalValue).toBe(expected);
          const gl = await prisma.journalLine.aggregate({ where: { accountId: org.accounts.inventoryAsset,
            entry: { organizationId: org.orgId, status: 'POSTED', date: { lte: new Date(`${day}T16:59:59.999Z`) } } }, _sum: { debit: true, credit: true } });
          expect(Number(gl._sum.debit) - Number(gl._sum.credit)).toBe(expected);
        }
      } finally { await cleanupOrg(org.orgId); }
    });
  }
  it('keeps an inactive item with negative stock in the undated valuation and flags it inactive', async () => {
    const org = await createTestOrg();
    try {
      // Sold before any receipt: negative on-hand with no open cost layer.
      const oversold = await createItem(org.orgId, 1000);
      await prisma.inventoryLedgerEntry.create({ data: { organizationId: org.orgId, itemId: oversold, date: DATE_A, documentType: 'SALES', documentId: `sale-${randomUUID()}`, qtyOut: 3 } });
      // Fully sold through, then retired: nothing left to value.
      const retired = await createItem(org.orgId, 1000);
      await receiveStock(org, retired, 2, 1000, DATE_A);
      await prisma.$transaction(tx => postStockAdjustmentToLedger(tx, org.orgId, {
        id: `adj-${randomUUID()}`, number: 'RETIRE', date: DATE_B, warehouseId: null,
        lines: [{ itemId: retired, oldQty: 2, newQty: 0, unitCost: 1000 }],
      }));
      await prisma.item.updateMany({ where: { id: { in: [oversold, retired] } }, data: { isActive: false } });
      const body = await (await getValuation(makeGet(org.orgId))).json();
      const rows = body.items as Array<{ itemId: string; totalQty: number; isActive: boolean }>;
      expect(rows.find(row => row.itemId === oversold)).toMatchObject({ totalQty: -3, isActive: false });
      expect(rows.some(row => row.itemId === retired)).toBe(false);
    } finally { await cleanupOrg(org.orgId); }
  });

  it('ledger-derived valuation equals the GL inventory account after a WA decrease', async () => {
    const org = await createTestOrg({ costingMethod: 'WEIGHTED_AVERAGE' });
    const itemId = await createItem(org.orgId, 1000);

    // Two receipts → 10 units, WA = 1100. Ledger/GL/lots all = 11000 so far.
    await receiveStock(org, itemId, 5, 1000, DATE_A);
    await receiveStock(org, itemId, 5, 1200, DATE_B);

    // Decrease 4 @ WA(1100) = 4400 → ledger/GL = 6600, but lot-sum stays 7000.
    await prisma.$transaction((tx) =>
      postStockAdjustmentToLedger(tx, org.orgId, {
        id: `adj-${randomUUID().slice(0, 8)}`, number: 'ADJ-WA', date: DATE_C, warehouseId: null,
        lines: [{ itemId, oldQty: 10, newQty: 6, unitCost: 9999 }],
      }),
    );

    const glInventory = await accountBalance(org.orgId, org.accounts.inventoryAsset);
    const ledger = await inventoryLedgerValue(org.orgId);
    const lots = await inventoryLotValue(org.orgId);
    expect(glInventory).toBeCloseTo(6600, 2);
    expect(ledger).toBeCloseTo(6600, 2);
    expect(lots).toBeCloseTo(6600, 2);
    const receipts = await prisma.inventoryLot.findMany({ where: { organizationId: org.orgId } });
    // Original purchase-price trace remains distinct from carrying value.
    expect(receipts.reduce((sum, lot) => sum + Number(lot.qtyBalance) * Number(lot.unitCost), 0)).toBe(7000);

    // The ledger-derived valuation reconciles to GL (NOT to the diverging lot-sum).
    const valuation = await computeLedgerValuation(prisma, org.orgId);
    const item = valuation.get(itemId);
    expect(item?.totalQty).toBeCloseTo(6, 4);
    expect(item?.totalValue).toBeCloseTo(6600, 2);
    const total = [...valuation.values()].reduce((s, v) => s + v.totalValue, 0);
    expect(total).toBeCloseTo(glInventory, 2);
    expect(total).toBeCloseTo(ledger, 2);

    await cleanupOrg(org.orgId);
  });

  it('the valuation report endpoint returns the GL-reconciled total under WA', async () => {
    const org = await createTestOrg({ costingMethod: 'WEIGHTED_AVERAGE' });
    const itemId = await createItem(org.orgId, 1000);

    await receiveStock(org, itemId, 5, 1000, DATE_A);
    await receiveStock(org, itemId, 5, 1200, DATE_B);
    await prisma.$transaction((tx) =>
      postStockAdjustmentToLedger(tx, org.orgId, {
        id: `adj-${randomUUID().slice(0, 8)}`, number: 'ADJ-WA-2', date: DATE_C, warehouseId: null,
        lines: [{ itemId, oldQty: 10, newQty: 6, unitCost: 9999 }],
      }),
    );

    const res = await getValuation(makeGet(org.orgId));
    expect(res.status).toBe(200);
    const body = await res.json();

    // Report, stored carrying values and GL tie to 6600; receipt-price trace is 7000.
    expect(body.summary.totalValue).toBeCloseTo(6600, 2);
    const row = body.items.find((i: { itemId: string }) => i.itemId === itemId);
    expect(row.totalQty).toBeCloseTo(6, 4);
    expect(row.totalValue).toBeCloseTo(6600, 2);

    await cleanupOrg(org.orgId);
  });
});
