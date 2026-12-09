/**
 * Stock Card report: one item's movements in a period, in posting order, with a
 * running balance that opens at Stock Valuation the day before and closes at
 * the same figures as Stock Movement for the same scope.
 *
 * Run with:  npm run test:int -- stock-card-report
 */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { postStockAdjustmentToLedger } from '../../stock-adjustment-posting';
import { voidStockAdjustment } from '../../stock-adjustment-void';
import { GET as getGlReport } from '@/src/app/api/v1/reports/gl/route';
import { prisma, createTestOrg, createItem, cleanupOrg, disconnect, type TestOrg } from './harness';

afterAll(async () => {
  await disconnect();
});

function get(orgId: string, params: Record<string, string>) {
  const url = new URL('/api/v1/reports/gl', 'http://localhost');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, {
    headers: { 'x-org-id': orgId, 'x-user-id': `stock-card-${randomUUID()}`, 'x-role-type': 'ADMIN' },
  });
}

let seq = 0;
async function adjust(org: TestOrg, itemId: string, warehouseId: string, date: string, oldQty: number, newQty: number, unitCost: number) {
  seq += 1;
  const number = `ADJ-${String(seq).padStart(4, '0')}`;
  const doc = await prisma.stockAdjustment.create({
    data: { organizationId: org.orgId, number, date: new Date(date), reason: `Count ${seq}`, status: 'APPROVED', warehouseId },
    select: { id: true },
  });
  await prisma.$transaction(tx => postStockAdjustmentToLedger(tx, org.orgId, {
    id: doc.id, number, date: new Date(date), warehouseId,
    lines: [{ itemId, oldQty, newQty, unitCost }],
  }));
  return { number, id: doc.id };
}

describe('Stock Card report', () => {
  it('lists each movement with a running balance that ties to Stock Movement', async () => {
    const org = await createTestOrg({ costingMethod: 'FIFO' });
    try {
      const wh2 = await prisma.warehouse.create({ data: { organizationId: org.orgId, code: 'WH-2', name: 'Second' }, select: { id: true } });
      const itemId = await createItem(org.orgId, 1000);
      const otherItemId = await createItem(org.orgId, 1000);

      await adjust(org, itemId, org.warehouseId, '2026-08-05T03:00:00Z', 0, 10, 1000);   // opening
      await adjust(org, itemId, wh2.id, '2026-08-25T03:00:00Z', 0, 3, 1100);             // opening, WH-2
      const { number: inPeriodIn, id: inPeriodInId } = await adjust(org, itemId, org.warehouseId, '2026-09-03T03:00:00Z', 10, 15, 1200);
      const { number: inPeriodOut } = await adjust(org, itemId, org.warehouseId, '2026-09-20T03:00:00Z', 15, 12, 1000);
      await adjust(org, otherItemId, org.warehouseId, '2026-09-10T03:00:00Z', 0, 50, 1000); // other item
      await adjust(org, itemId, org.warehouseId, '2026-10-05T03:00:00Z', 12, 112, 1000);   // after period

      // Deactivating the item must not hide its card.
      await prisma.item.update({ where: { id: itemId }, data: { isActive: false } });

      for (const warehouseId of [undefined, org.warehouseId, wh2.id]) {
        const scope: Record<string, string> = warehouseId ? { warehouseId } : {};
        const period = { dateFrom: '2026-09-01', dateTo: '2026-09-30', ...scope };
        const cardRes = await getGlReport(get(org.orgId, { type: 'stock-card', itemId, ...period }));
        expect(cardRes.status).toBe(200);
        const card = await cardRes.json();
        const movement = await (await getGlReport(get(org.orgId, { type: 'stock-movement', itemId, ...period }))).json();
        const [m] = movement.rows;

        expect(card.opening).toEqual({ qty: m.openingBalance, value: m.openingValue });
        expect(card.closing).toEqual({ qty: m.closingBalance, value: m.closingValue });
        expect(card.totals).toMatchObject({ qtyIn: m.totalIn, qtyOut: m.totalOut, valueChange: m.movementValue });
        const last = card.rows.at(-1);
        expect(last ? last.balanceQty : card.opening.qty).toBe(card.closing.qty);
        expect(last ? last.balanceValue : card.opening.value).toBe(card.closing.value);
      }

      const all = await (await getGlReport(get(org.orgId, { type: 'stock-card', itemId, dateFrom: '2026-09-01', dateTo: '2026-09-30' }))).json();
      expect(all.item).toMatchObject({ id: itemId, isActive: false });
      expect(all.opening).toEqual({ qty: 13, value: 13300 });
      expect(all.rows).toHaveLength(2);
      expect(all.rows[0]).toMatchObject({
        typeLabel: 'Stock adjustment', documentNumber: inPeriodIn, party: 'Count 3',
        qtyIn: 5, qtyOut: 0, valueChange: 6000, balanceQty: 18, balanceValue: 19300,
      });
      expect(all.rows[1]).toMatchObject({
        documentNumber: inPeriodOut, qtyIn: 0, qtyOut: 3, balanceQty: 15,
      });
      expect(all.closing.qty).toBe(15);
      expect(all.truncated).toBe(false);

      const second = await (await getGlReport(get(org.orgId, { type: 'stock-card', itemId, dateFrom: '2026-09-01', dateTo: '2026-09-30', warehouseId: wh2.id }))).json();
      expect(second.rows).toHaveLength(0);
      expect(second.opening).toEqual({ qty: 3, value: 3300 });
      expect(second.closing).toEqual({ qty: 3, value: 3300 });

      // Voiding an adjustment keeps its row and adds the reversal, labelled as the void.
      await prisma.$transaction(tx => voidStockAdjustment(tx, org.orgId, inPeriodInId, { date: new Date('2026-09-25T03:00:00Z') }));
      const voided = await (await getGlReport(get(org.orgId, { type: 'stock-card', itemId, dateFrom: '2026-09-01', dateTo: '2026-09-30' }))).json();
      expect(voided.rows.map((r: { typeLabel: string; documentNumber: string; qtyIn: number; qtyOut: number }) => [r.typeLabel, r.documentNumber, r.qtyIn, r.qtyOut])).toEqual([
        ['Stock adjustment', inPeriodIn, 5, 0],
        ['Stock adjustment', inPeriodOut, 0, 3],
        ['Void of stock adjustment', inPeriodIn, 0, 5],
      ]);
      expect(voided.closing.qty).toBe(10);

      // No item, unknown item, or another company's item.
      expect((await getGlReport(get(org.orgId, { type: 'stock-card', dateFrom: '2026-09-01', dateTo: '2026-09-30' }))).status).toBe(400);
      expect((await getGlReport(get(org.orgId, { type: 'stock-card', itemId: 'missing', dateFrom: '2026-09-01', dateTo: '2026-09-30' }))).status).toBe(404);
      const other = await createTestOrg({ costingMethod: 'FIFO' });
      try {
        expect((await getGlReport(get(other.orgId, { type: 'stock-card', itemId, dateFrom: '2026-09-01', dateTo: '2026-09-30' }))).status).toBe(404);
      } finally {
        await cleanupOrg(other.orgId);
      }
    } finally {
      await cleanupOrg(org.orgId);
    }
  });
});
