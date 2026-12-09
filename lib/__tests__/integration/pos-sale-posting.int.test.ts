import { afterAll, describe, expect, it } from 'vitest';
import { prisma, createTestOrg, assertTrialBalanced, accountBalance, cleanupOrg, disconnect, TOLERANCE, type TestOrg } from './harness';
import { receiveBatch } from '@/lib/pos/batch-stock-in';
import { postPosSale, type PosSaleInput } from '@/lib/pos/sale-posting';
import { nextNumber } from '@/lib/api-utils';
import { postArPaymentIfNeeded } from '@/lib/payment-posting';
import { postInvoiceSend } from '@/lib/invoice-send-posting';
import { syncArPaymentSettlement } from '@/lib/settlement-status';
import type { Prisma } from '@prisma/client';
import { lockInventoryItems } from '@/lib/inventory-costing';
import { advisoryLockKey } from '@/lib/advisory-lock';
import { postStockAdjustmentToLedger } from '@/lib/stock-adjustment-posting';
import { assertInventoryReconciled } from './harness';
import { changeInventoryCostingMethod } from '@/lib/inventory-costing-switch';
import { addItem, cartTotal, emptyCart, setQty, toSaleLines } from '@/src/pos/state/cart';

afterAll(async () => {
  await disconnect();
});

async function setup(): Promise<{ org: TestOrg; itemId: string; registerId: string; shiftId: string }> {
  const org = await createTestOrg({ costingMethod: 'FIFO' });
  await prisma.account.upsert({
    where: { organizationId_code: { organizationId: org.orgId, code: '5100' } },
    update: {},
    create: { organizationId: org.orgId, code: '5100', name: 'Cost of Goods Sold', type: 'EXPENSE', normalSide: 'DEBIT' },
  });
  await prisma.account.upsert({
    where: { organizationId_code: { organizationId: org.orgId, code: '2130' } },
    update: {},
    create: { organizationId: org.orgId, code: '2130', name: 'Output Tax Payable (PPN)', type: 'LIABILITY', normalSide: 'CREDIT' },
  });
  const walkIn = await prisma.customer.create({
    data: { organizationId: org.orgId, code: 'WALK-IN', name: 'Walk-in Customer' },
    select: { id: true },
  });
  void walkIn;
  const item = await prisma.item.create({
    data: { organizationId: org.orgId, sku: `SKU-${Date.now()}`, name: 'Paracetamol 500mg', type: 'PRODUCT', sellingPrice: 5000, costPrice: 2000, requiresBatchTracking: true, drugClass: 'OBAT_BEBAS' },
    select: { id: true },
  });
  const register = await prisma.posRegister.create({
    data: { organizationId: org.orgId, code: 'REG-1', name: 'Register 1', warehouseId: org.warehouseId },
    select: { id: true },
  });
  const shift = await prisma.posShift.create({
    data: { organizationId: org.orgId, registerId: register.id, cashierId: 'user-cashier', openingFloat: 100000, status: 'OPEN' },
    select: { id: true },
  });
  await prisma.$transaction((tx) =>
    receiveBatch(tx, org.orgId, { itemId: item.id, warehouseId: org.warehouseId, batchNumber: 'PCT-EARLY', expiryDate: new Date('2026-10-01'), qty: 5, unitCost: 2000, date: new Date('2026-07-01') }),
  );
  await prisma.$transaction((tx) =>
    receiveBatch(tx, org.orgId, { itemId: item.id, warehouseId: org.warehouseId, batchNumber: 'PCT-LATE', expiryDate: new Date('2027-10-01'), qty: 100, unitCost: 2000, date: new Date('2026-07-02') }),
  );
  return { org, itemId: item.id, registerId: register.id, shiftId: shift.id };
}

function saleInput(itemId: string, registerId: string, shiftId: string, clientSaleId: string): PosSaleInput {
  return {
    clientSaleId,
    registerId,
    shiftId,
    cashierId: 'user-cashier',
    warehouseId: null,
    lines: [{ itemId, description: 'Paracetamol 500mg', quantity: 6, price: 5000, discountPct: 0 }],
    tenders: [{ method: 'CASH', amount: 30000 }],
    date: new Date('2026-07-03'),
  };
}

describe('postPosSale', () => {
  it.each([
    { tender: 'exact cash', amounts: [6.66], change: 0 },
    { tender: 'split cash', amounts: [3.33, 3.34], change: 0.01 },
  ])('keeps the Rp6.66 cart, invoice and GL in agreement with $tender', async ({ amounts, change }) => {
    const { org, registerId, shiftId } = await setup();
    try {
      let cart = emptyCart();
      for (const sku of ['ROUND-A', 'ROUND-B']) {
        const item = await prisma.item.create({ data: { organizationId: org.orgId, sku, name: sku, type: 'SERVICE', sellingPrice: 10 } });
        cart = setQty(addItem(cart, { id: item.id, sku, name: item.name, sellingPrice: 10 }), item.id, 0.3333);
      }
      expect(cartTotal(cart)).toBe(6.66);
      const input: PosSaleInput = {
        clientSaleId: 'fractional-lines', registerId, shiftId, cashierId: 'user-cashier',
        warehouseId: null, date: new Date('2026-07-03'), lines: toSaleLines(cart),
        tenders: amounts.map(amount => ({ method: 'CASH', amount })),
      };
      const checkout = () => prisma.$transaction(tx => postPosSale(tx, org.orgId, input));
      const sale = await checkout();
      expect(sale.totalAmount).toBe(6.66);
      expect(sale.change).toBe(change);
      expect(sale.breakdown).toEqual({ subtotal: 6, taxAmount: 0.66, serviceChargeNet: 0 });

      const invoice = await prisma.salesInvoice.findUniqueOrThrow({ where: { id: sale.salesInvoiceId }, include: { lines: true } });
      expect(invoice.status).toBe('PAID');
      expect(invoice.lines.map(line => line.lineSubtotal.toFixed(2))).toEqual(['3.33', '3.33']);
      expect([invoice.subtotal, invoice.taxAmount, invoice.totalAmount].map(amount => amount.toFixed(2))).toEqual(['6.00', '0.66', '6.66']);
      expect(invoice.postingJournalIds).toHaveLength(1);
      const journal = await prisma.journalEntry.findUniqueOrThrow({ where: { id: invoice.postingJournalIds[0] }, include: { lines: true } });
      const outputTax = await prisma.account.findUniqueOrThrow({ where: { organizationId_code: { organizationId: org.orgId, code: '2130' } } });
      expect([journal.totalDebit.toFixed(2), journal.totalCredit.toFixed(2)]).toEqual(['6.66', '6.66']);
      expect(Object.fromEntries(journal.lines.map(line => [line.accountId, [line.debit.toFixed(2), line.credit.toFixed(2)]]))).toEqual({
        [org.accounts.arControl]: ['6.66', '0.00'],
        [org.accounts.salesRevenue]: ['0.00', '6.00'],
        [outputTax.id]: ['0.00', '0.66'],
      });
      const allocation = await prisma.aRPaymentAllocation.findFirstOrThrow({ where: { invoiceId: invoice.id }, include: { payment: true } });
      expect(allocation.amountApplied.toFixed(2)).toBe('6.66');
      const receiptLines = await prisma.journalLine.findMany({ where: { entryId: allocation.payment.journalEntryId! } });
      expect(receiptLines.find(line => line.accountId === org.accounts.bankAsset)?.debit.toFixed(2)).toBe('6.66');
      expect(receiptLines.find(line => line.accountId === org.accounts.arControl)?.credit.toFixed(2)).toBe('6.66');
      const tenders = await prisma.posTender.findMany({ where: { posSaleId: sale.posSaleId } });
      expect(tenders.reduce((sum, tender) => sum.plus(tender.amount).minus(tender.changeGiven), invoice.totalAmount.minus(invoice.totalAmount)).toFixed(2)).toBe('6.66');
      expect(sale.replayed).toBe(false);
      expect(await checkout()).toEqual({ ...sale, replayed: true });
    } finally {
      await cleanupOrg(org.orgId);
    }
  });

  it('Weighted Average uses the register warehouse for both batches and inventory cost', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    try {
      const other = await prisma.warehouse.create({ data: { organizationId: org.orgId, code: 'OTHER', name: 'Other warehouse' } });
      await prisma.$transaction(tx => receiveBatch(tx, org.orgId, { itemId, warehouseId: other.id, batchNumber: 'OTHER-OLDER',
        expiryDate: new Date('2027-10-01'), qty: 20, unitCost: 1000, date: new Date('2026-06-01') }));
      await prisma.$transaction(tx => changeInventoryCostingMethod(tx, org.orgId, 'WEIGHTED_AVERAGE', new Date('2026-07-03')));
      const result = await prisma.$transaction(tx => postPosSale(tx, org.orgId, saleInput(itemId, registerId, shiftId, 'warehouse-wa')));
      const entries = await prisma.inventoryLedgerEntry.findMany({ where: { organizationId: org.orgId, documentType: 'SALES', documentId: result.salesInvoiceId } });
      expect(entries.map(entry => [entry.warehouseId, Number(entry.qtyOut), Number(entry.valueChange)])).toEqual([[org.warehouseId, 6, -12000]]);
      const otherStock = await prisma.stockBatch.aggregate({ where: { organizationId: org.orgId, warehouseId: other.id }, _sum: { qtyOnHand: true } });
      expect(Number(otherStock._sum.qtyOnHand)).toBe(20);
      expect(await accountBalance(org.orgId, org.accounts.inventoryAsset)).toBe(218000);
      expect(await accountBalance(org.orgId, org.accounts.cogsExpense)).toBe(12000);
      await assertInventoryReconciled(org.orgId); await assertTrialBalanced(org.orgId);
    } finally { await cleanupOrg(org.orgId); }
  });
  it('a reverse-order batch cart and sorted adjustment finish without an item-lock cycle', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    try {
      const second = await prisma.item.create({ data: { organizationId: org.orgId, sku: 'SECOND', name: 'Second batch item',
        type: 'PRODUCT', requiresBatchTracking: true, costPrice: 2000, sellingPrice: 5000 } });
      await prisma.$transaction(tx => receiveBatch(tx, org.orgId, { itemId: second.id, warehouseId: org.warehouseId,
        batchNumber: 'SECOND', expiryDate: new Date('2027-10-01'), qty: 105, unitCost: 2000, date: new Date('2026-07-01') }));
      const [a, b] = [itemId, second.id].sort();
      const adj = await prisma.stockAdjustment.create({ data: { organizationId: org.orgId, number: 'ADJ-POS-ORDER',
        date: new Date('2026-07-03'), reason: 'Concurrent POS adjustment', status: 'APPROVED' } });
      let ready!: () => void, attemptingA!: () => void;
      const heldA = new Promise<void>(done => { ready = done; });
      const posAttemptsA = new Promise<void>(done => { attemptingA = done; });
      const adjusting = prisma.$transaction(async tx => {
        await lockInventoryItems(tx, org.orgId, [a]); ready();
        await posAttemptsA;
        await postStockAdjustmentToLedger(tx, org.orgId, { ...adj, warehouseId: org.warehouseId,
          lines: [a, b].map(id => ({ itemId: id, oldQty: 105, newQty: 104, unitCost: 2000 })) });
      }, { timeout: 10000 });
      const settledAdjustment = adjusting.then(() => undefined, error => error);
      await heldA;
      const input = saleInput(itemId, registerId, shiftId, 'client-sorted-item-locks');
      input.lines = [b, a].map(id => ({ itemId: id, description: 'Batch item', quantity: 1, price: 5000, discountPct: 0 }));
      input.tenders = [{ method: 'CASH', amount: 10000 }];
      const checkout = prisma.$transaction(tx => postPosSale(new Proxy(tx, {
        get(target, key) {
          const value = Reflect.get(target, key);
          if (key === '$executeRaw') return (...args: unknown[]) => {
            if (String(args[0]).includes('pg_advisory_xact_lock') && args[1] === advisoryLockKey(`item-stock:${org.orgId}:${a}`)) attemptingA();
            return Reflect.apply(value, target, args);
          };
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }), org.orgId, input), { timeout: 10000 });
      checkout.catch(() => attemptingA());
      const outcomes = await Promise.allSettled([adjusting, checkout]);
      expect(outcomes.map(result => result.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await settledAdjustment).toBeUndefined();
      const lots = await prisma.inventoryLot.findMany({ where: { organizationId: org.orgId } });
      for (const id of [a, b]) expect(lots.filter(lot => lot.itemId === id).reduce((sum, lot) => sum + Number(lot.qtyBalance), 0)).toBe(103);
      expect(await accountBalance(org.orgId, org.accounts.cogsExpense)).toBe(4000);
      expect(await accountBalance(org.orgId, org.accounts.inventoryAdjustment)).toBe(4000);
      await assertInventoryReconciled(org.orgId, 'POS/adjustment item order');
      await assertTrialBalanced(org.orgId, 'POS/adjustment item order');
    } finally { await cleanupOrg(org.orgId); }
  });


  it.each(['Kasir 1', 'Laci Kasir'])('posts to the configured register asset named %s without cash keywords', async name => {
    const { org, itemId, registerId, shiftId } = await setup();
    try {
      const cash = await prisma.account.create({ data: { organizationId: org.orgId, code: '1195', name, type: 'ASSET', normalSide: 'DEBIT' } });
      await prisma.posRegister.update({ where: { id: registerId }, data: { cashAccountId: cash.id } });
      const input = saleInput(itemId, registerId, shiftId, 'configured-drawer');
      const result = await prisma.$transaction(tx => postPosSale(tx, org.orgId, input));
      expect((await prisma.salesInvoice.findUniqueOrThrow({ where: { id: result.salesInvoiceId } })).status).toBe('PAID');
      expect(await accountBalance(org.orgId, cash.id)).toBe(30000);
      await assertTrialBalanced(org.orgId, 'keyword-free POS drawer');
      const retry = await prisma.$transaction(tx => postPosSale(tx, org.orgId, input));
      expect(retry.posSaleId).toBe(result.posSaleId);
      expect(await accountBalance(org.orgId, cash.id)).toBe(30000);
    } finally { await cleanupOrg(org.orgId); }
  });

  it('configured register cash still rejects foreign, inactive, header and non-asset accounts with whole-sale rollback', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    const other = await createTestOrg();
    try {
      const inactive = await prisma.account.create({ data: { organizationId: org.orgId, code: '1196', name: 'Kasir 1', type: 'ASSET', normalSide: 'DEBIT', isActive: false } });
      const header = await prisma.account.create({ data: { organizationId: org.orgId, code: '1197', name: 'Laci Kasir', type: 'ASSET', normalSide: 'DEBIT', isPostable: false } });
      const before = await prisma.journalEntry.count({ where: { organizationId: org.orgId } });
      for (const accountId of [other.accounts.bankAsset, inactive.id, header.id, org.accounts.salesRevenue]) {
        await prisma.posRegister.update({ where: { id: registerId }, data: { cashAccountId: accountId } });
        await expect(prisma.$transaction(tx => postPosSale(tx, org.orgId, saleInput(itemId, registerId, shiftId, 'invalid-drawer')))).rejects.toMatchObject({ status: 422 });
        expect(await prisma.journalEntry.count({ where: { organizationId: org.orgId } })).toBe(before);
        expect(await prisma.salesInvoice.count({ where: { organizationId: org.orgId } })).toBe(0);
        expect(await prisma.aRPayment.count({ where: { organizationId: org.orgId } })).toBe(0);
        expect(await prisma.posSale.count({ where: { organizationId: org.orgId } })).toBe(0);
        const batch = await prisma.stockBatch.findFirstOrThrow({ where: { organizationId: org.orgId, batchNumber: 'PCT-EARLY' } });
        expect(Number(batch.qtyOnHand)).toBe(5);
      }
    } finally { await cleanupOrg(org.orgId); await cleanupOrg(other.orgId); }
  });

  it('does not deadlock with a receipt holding the payment sequence lock', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    const customer = await prisma.customer.findFirstOrThrow({ where: { organizationId: org.orgId } });
    const invoice = await prisma.salesInvoice.create({ data: { organizationId: org.orgId, customerId: customer.id, number: 'LOCK-INVOICE', issueDate: new Date('2026-07-03'), status: 'SENT', subtotal: 100, totalAmount: 100 } });
    await prisma.$transaction(tx => postInvoiceSend(tx, org.orgId, invoice.id));
    let paymentKey: unknown;
    let ready!: () => void, waiting!: () => void;
    const arReady = new Promise<void>(resolve => { ready = resolve; });
    const posWaiting = new Promise<void>(resolve => { waiting = resolve; });
    const wrap = (tx: Prisma.TransactionClient, onLock: (key: unknown) => void) => new Proxy(tx, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === '$executeRaw') return (...args: unknown[]) => {
          if (String(args[0]).includes('pg_advisory_xact_lock')) onLock(args[1]);
          return Reflect.apply(value, target, args);
        };
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const receipt = prisma.$transaction(async tx => {
      const number = await nextNumber(wrap(tx, key => { paymentKey = key; }), 'ARPayment', 'number', 'ARP', org.orgId);
      ready();
      await posWaiting;
      const payment = await tx.aRPayment.create({ data: { organizationId: org.orgId, customerId: customer.id, number, date: new Date('2026-07-03'), method: 'CASH', status: 'COMPLETED', totalAmount: 100, allocations: { create: { invoiceId: invoice.id, amountApplied: 100 } } } });
      await postArPaymentIfNeeded(tx, org.orgId, payment.id);
      await syncArPaymentSettlement(tx, org.orgId, payment.id);
    }, { timeout: 10000 });
    await arReady;
    const checkout = prisma.$transaction(tx => postPosSale(wrap(tx, key => { if (key === paymentKey) waiting(); }), org.orgId, saleInput(itemId, registerId, shiftId, 'client-lock-order')), { timeout: 10000 });
    // If checkout fails before reaching its payment lock, release the barrier.
    checkout.catch(() => waiting());
    try {
      const outcomes = await Promise.allSettled([receipt, checkout]);
      expect(outcomes.map(result => result.status)).toEqual(['fulfilled', 'fulfilled']);
      await assertTrialBalanced(org.orgId, 'mixed POS and AR lock order');
      expect((await prisma.salesInvoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('PAID');
    } finally { await cleanupOrg(org.orgId); }
  });
  it('posts a balanced cash sale, settles AR to zero, and decrements FEFO batches', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    const result = await prisma.$transaction((tx) => postPosSale(tx, org.orgId, saleInput(itemId, registerId, shiftId, 'client-1')));
    expect(result.change).toBe(0);
    expect(result.totalAmount).toBe(30000);
    const report = await assertTrialBalanced(org.orgId, 'pos sale');
    expect(report.summary.endingDebit).toBeCloseTo(report.summary.endingCredit, TOLERANCE);
    const invoice = await prisma.salesInvoice.findUnique({ where: { id: result.salesInvoiceId }, select: { status: true } });
    // A POS sale is settled by its own cash receipt, so it lands as PAID.
    expect(invoice?.status).toBe('PAID');
    const early = await prisma.stockBatch.findFirst({ where: { organizationId: org.orgId, itemId, batchNumber: 'PCT-EARLY' }, select: { qtyOnHand: true } });
    const late = await prisma.stockBatch.findFirst({ where: { organizationId: org.orgId, itemId, batchNumber: 'PCT-LATE' }, select: { qtyOnHand: true } });
    expect(Number(early?.qtyOnHand)).toBe(0);
    expect(Number(late?.qtyOnHand)).toBe(99);
    const arAccount = await prisma.account.findFirst({ where: { organizationId: org.orgId, code: '1210' }, select: { id: true } });
    const arBalance = await accountBalance(org.orgId, arAccount!.id);
    expect(Math.abs(arBalance)).toBeLessThan(TOLERANCE);
    await cleanupOrg(org.orgId);
  });

  it('is idempotent on clientSaleId (replay returns the same sale, no double-post)', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    const first = await prisma.$transaction((tx) => postPosSale(tx, org.orgId, saleInput(itemId, registerId, shiftId, 'client-dup')));
    const second = await prisma.$transaction((tx) => postPosSale(tx, org.orgId, saleInput(itemId, registerId, shiftId, 'client-dup')));
    expect(second.posSaleId).toBe(first.posSaleId);
    const count = await prisma.posSale.count({ where: { organizationId: org.orgId, clientSaleId: 'client-dup' } });
    expect(count).toBe(1);
    await cleanupOrg(org.orgId);
  });

  it('rejects a sale when no non-expired batch has enough stock', async () => {
    const { org, itemId, registerId, shiftId } = await setup();
    const tooMany = saleInput(itemId, registerId, shiftId, 'client-oversell');
    tooMany.lines[0].quantity = 10000;
    tooMany.tenders[0].amount = 50000000;
    await expect(prisma.$transaction((tx) => postPosSale(tx, org.orgId, tooMany))).rejects.toThrow(/insufficient|stock/i);
    await cleanupOrg(org.orgId);
  });

  it('rejects a sale when the shift belongs to a different register', async () => {
    const { org, itemId, shiftId } = await setup();
    // A SECOND register in the same org. The open shift from setup() is bound to
    // the FIRST register, so posting against this one must be rejected.
    const secondRegister = await prisma.posRegister.create({
      data: { organizationId: org.orgId, code: 'REG-2', name: 'Register 2', warehouseId: org.warehouseId },
      select: { id: true },
    });
    const input = saleInput(itemId, secondRegister.id, shiftId, 'client-mismatch');
    await expect(prisma.$transaction((tx) => postPosSale(tx, org.orgId, input))).rejects.toThrow(/does not belong/i);
    await cleanupOrg(org.orgId);
  });
});
