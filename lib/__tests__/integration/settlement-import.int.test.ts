/**
 * Integration: settlement reconciliation service (wallet model).
 *
 * Drives `importSettlement` against the real test Postgres DB. Each test first
 * runs ②'s `importMarketplaceOrders` to create a marketplace order + its wallet
 * receipt (the gross X sits in the wallet), then settles it: fees are booked
 * against the wallet, dropping it to the net released N.
 *
 * Asserts: the happy path posts one balanced settlement and stamps the receipt;
 * an unimported order is skipped with nothing posted; and re-settling is an
 * idempotent no-op (GL unchanged).
 *
 * Run with: npx vitest run --config vitest.integration.config.ts \
 *   lib/__tests__/integration/settlement-import.int.test.ts
 */
import { afterAll, describe, expect, it } from 'vitest';
import { importMarketplaceOrders, type ImportOrder } from '../../marketplace-import';
import type { MarketplaceImportPreview } from '../../marketplace-import-preview';
import { importSettlement } from '../../settlement-import';
import { postJournalEntry } from '../../journal-posting';
import { postOpeningStockIfNeeded } from '../../inventory-opening';
import { postSalesReturnOnApproval } from '../../sales-return-posting';
import { postCreditNoteOnApply } from '../../credit-note-posting';
import { voidCreditNote } from '../../note-void';
import { voidArPayment } from '../../payment-void';
import {
  prisma,
  createTestOrg,
  assertTrialBalanced,
  accountBalance,
  cleanupOrg,
  disconnect,
} from './harness';
import type { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { POST as createBankTransaction } from '@/src/app/api/v1/bank-transactions/route';
import { POST as autoMatchStatement } from '@/src/app/api/v1/bank-statements/match/route';
import { POST as previewImport } from '@/src/app/api/v1/integrations/[id]/import/preview/route';
import { POST as submitImport } from '@/src/app/api/v1/integrations/[id]/import/route';
import { POST as submitSettlement } from '@/src/app/api/v1/integrations/[id]/settlement-import/route';
import { PUT as updateInvoice } from '@/src/app/api/v1/invoices/[id]/route';
import { DELETE as deleteShop } from '@/src/app/api/v1/integrations/[id]/route';

const SEED_DATE = new Date('2026-01-01T00:00:00.000Z');

afterAll(async () => {
  await disconnect();
});

function marketplaceRequest(orgId: string, userId: string, connectionId: string, path: string, body: unknown) {
  return new NextRequest(`http://localhost/api/v1/integrations/${connectionId}/${path}`, {
    method: 'POST',
    headers: { 'x-org-id': orgId, 'x-user-id': userId, 'x-role-type': 'ADMIN', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

let seq = 0;
function tag(): string {
  seq += 1;
  return `${Date.now().toString(36)}-${seq}`;
}

async function createUser(): Promise<string> {
  const u = await prisma.user.create({
    data: { email: `settle-user-${tag()}@test.local`, fullName: 'Settlement User' },
    select: { id: true },
  });
  return u.id;
}

async function createCustomer(orgId: string): Promise<string> {
  const c = await prisma.customer.create({
    data: { organizationId: orgId, code: `C-${tag()}`, name: 'Marketplace Customer' },
    select: { id: true },
  });
  return c.id;
}

/** A BankAccount whose name matches the seeded 'Cash & Bank' GL account so the
 *  wallet resolves to a real GL asset account (same trick as ②'s test). */
async function createWalletBank(orgId: string): Promise<string> {
  const b = await prisma.bankAccount.create({
    data: { organizationId: orgId, name: 'Cash & Bank', bankName: 'Cash & Bank' },
    select: { id: true },
  });
  return b.id;
}

/** A real postable Expense GL account for a fee mapping slot. */
async function createExpenseAccount(orgId: string, code: string, name: string): Promise<string> {
  const a = await prisma.account.create({
    data: {
      organizationId: orgId,
      code,
      name,
      type: 'EXPENSE',
      normalSide: 'DEBIT',
      isActive: true,
      isPostable: true,
    },
    select: { id: true },
  });
  return a.id;
}

/** An active product carrying real on-hand stock (posts opening stock the same
 *  way production does so COGS has a cost layer and the trial balance stays
 *  meaningful). */
async function createStockedItem(orgId: string, unitCost: number, qty: number): Promise<string> {
  let itemId = '';
  await prisma.$transaction(async (tx) => {
    const item = await tx.item.create({
      data: {
        organizationId: orgId,
        sku: `SKU-STK-${tag()}`,
        name: 'Stocked Product',
        type: 'PRODUCT',
        unit: 'PCS',
        sellingPrice: unitCost * 2,
        costPrice: unitCost,
        openingStock: qty,
        isActive: true,
      },
      select: { id: true },
    });
    itemId = item.id;
    await postOpeningStockIfNeeded(tx, orgId, item.id, SEED_DATE);
  });
  return itemId;
}

interface ImportedOrder {
  orgId: string;
  userId: string;
  connectionId: string;
  /** Gross X of the imported order (invoice total). */
  gross: number;
  walletAccountId: string;
  preview?: MarketplaceImportPreview;
}

/**
 * Seed an org with a wallet bank, fee-account mappings, and a stocked item,
 * then run ②'s import to create order 'ORD1' (invoice + wallet receipt).
 */
async function seedImportedOrder(options: {
  tax?: boolean;
  shipmentDate?: string;
  recordPayment?: boolean;
  paymentMode?: 'direct' | 'settlement_import';
  line?: Pick<ImportOrder['lines'][number], 'quantity' | 'unitPrice' | 'sourceLineAmount'>;
} = {}): Promise<ImportedOrder> {
  const org = await createTestOrg();
  if (options.tax) {
    const outputTax = await prisma.account.create({ data: { organizationId: org.orgId, code: `2200-${tag()}`, name: 'Output Tax', type: 'LIABILITY', normalSide: 'CREDIT', isActive: true, isPostable: true } });
    await prisma.organization.update({ where: { id: org.orgId }, data: { taxEnabled: true, taxDefaultRate: 11, accountDefaults: { ...org.accounts, arTax: outputTax.id } } });
  } else if (options.line) {
    await prisma.organization.update({ where: { id: org.orgId }, data: { taxEnabled: false } });
  }
  const userId = await createUser();
  const customerId = await createCustomer(org.orgId);
  const bankId = await createWalletBank(org.orgId);
  const exp1 = await createExpenseAccount(org.orgId, `6101-${tag()}`, 'Platform Fee');
  const exp2 = await createExpenseAccount(org.orgId, `6102-${tag()}`, 'Affiliate Fee');
  const exp3 = await createExpenseAccount(org.orgId, `6103-${tag()}`, 'Settlement Adjustment');

  const conn = await prisma.ecommerceConnection.create({
    data: {
      organizationId: org.orgId,
      platform: 'SHOPEE',
      shopName: `Shop-${tag()}`,
      customerId,
      holdingAccountId: bankId,
      mappings: {
        ...(options.paymentMode ? { paymentMode: options.paymentMode } : {}),
        fees: {
          platformFeeAccountId: exp1,
          affiliateFeeAccountId: exp2,
          adjustmentAccountId: exp3,
        },
        shipping: {},
        others: {},
      } as Prisma.InputJsonValue,
    },
    select: { id: true },
  });

  const itemId = await createStockedItem(org.orgId, 50_000, 50);

  // Gross X = 5 × 100_000 = 500_000 (tax disabled path: totals = subtotal).
  const order: ImportOrder = {
    orderNo: 'ORD1',
    issueDate: options.shipmentDate ?? '2026-06-01',
    lines: [
      { itemId, description: 'Stocked Product', sku: 'SKU-STK', ...(options.line ?? { quantity: 5, unitPrice: 100_000 }) },
    ],
  };
  const importOptions = { recordPayment: options.recordPayment ?? true };
  let preview: MarketplaceImportPreview | undefined;
  if (options.line?.sourceLineAmount != null) {
    const context = { params: Promise.resolve({ id: conn.id }) };
    const previewResponse = await previewImport(marketplaceRequest(org.orgId, userId, conn.id, 'import/preview', {
      orders: [{ ...order, sourceTotal: options.line.sourceLineAmount, missingDate: false }],
      options: importOptions,
    }), context);
    expect(previewResponse.status).toBe(200);
    preview = await previewResponse.json();
    const importResponse = await submitImport(marketplaceRequest(org.orgId, userId, conn.id, 'import', {
      orders: [order], options: importOptions,
    }), context);
    expect(importResponse.status).toBe(200);
    expect(await importResponse.json()).toMatchObject({ created: 1, failed: [] });
  } else {
    const result = await importMarketplaceOrders(org.orgId, userId, conn.id, [order], importOptions);
    expect(result.created).toBe(1);
  }

  const invoice = await prisma.salesInvoice.findFirst({
    where: { organizationId: org.orgId, poNumber: 'ORD1' },
    select: { totalAmount: true },
  });
  const gross = Number(invoice?.totalAmount ?? 0);

  // Resolve the wallet GL account id (same name-match as production) so we can
  // assert its net balance.
  const walletAcct = await prisma.account.findFirst({
    where: { organizationId: org.orgId, name: 'Cash & Bank' },
    select: { id: true },
  });

  return {
    orgId: org.orgId,
    preview,
    userId,
    connectionId: conn.id,
    gross,
    walletAccountId: walletAcct!.id,
  };
}

async function makeRefund(s: ImportedOrder, amounts: number[]) {
  const invoice = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' }, include: { lines: true } });
  const line = invoice.lines[0];
  const salesReturn = await prisma.$transaction(async tx => {
    const row = await tx.salesReturn.create({ data: {
      organizationId: s.orgId, number: `SR-${tag()}`, customerId: invoice.customerId, invoiceId: invoice.id,
      returnDate: new Date('2026-07-02'), status: 'APPROVED', subtotal: invoice.subtotal, taxAmount: invoice.taxAmount, totalAmount: invoice.totalAmount,
      lines: { create: [{ lineNo: 1, sourceInvoiceLineId: line.id, itemId: line.itemId, qtySold: line.quantity, qtyReturn: line.quantity, price: line.price, goodsReceived: false }] },
    } });
    await postSalesReturnOnApproval(tx, row.id);
    return row;
  });
  const notes = [];
  for (const amount of amounts) {
    notes.push(await prisma.$transaction(async tx => {
      const note = await tx.creditNote.create({ data: {
        organizationId: s.orgId, number: `CN-${tag()}`, customerId: invoice.customerId, sourceInvoiceId: invoice.id, salesReturnId: salesReturn.id,
        date: new Date('2026-07-03'), settlementType: 'REFUND', settlementAccountId: s.walletAccountId,
        status: 'APPLIED', amount, taxAmount: 0, applyTax: false,
      } });
      await postCreditNoteOnApply(tx, note.id);
      return note;
    }));
  }
  return { invoice, notes };
}

async function settleGross(s: ImportedOrder) {
  const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross, charges: {} }] });
  expect(result.failed).toEqual([]);
  expect(result.posted).toBe(1);
}

function laterRefund(noteNumber: string, amount: number) {
  return { orders: [{ orderId: 'ORD1', netReleased: -amount, charges: { refund: amount }, refundOnly: true, refundCreditNoteNumbers: [noteNumber] }] };
}

describe('settlement reconciliation service', () => {
  it('leaves configured Unpaid Shopee sales open and creates one receipt only on a valid settlement', async () => {
    const s = await seedImportedOrder({ paymentMode: 'settlement_import', recordPayment: true });
    try {
      const invoice = () => prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' } });
      const receipts = () => prisma.aRPayment.findMany({ where: { organizationId: s.orgId, ecommerceConnectionId: s.connectionId } });
      expect(await invoice()).toMatchObject({ status: 'SENT', marketplaceConnectionId: s.connectionId, marketplacePaymentMode: 'SETTLEMENT_IMPORT' });
      expect(await receipts()).toHaveLength(0);
      const order = { orderId: 'ORD1', settlementDate: '2026-07-22', netReleased: s.gross - 100, charges: { commissionFee: 100 } };
      const wrongAmount = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ ...order, netReleased: s.gross }] });
      expect(wrongAmount.failed[0]?.reason).toContain('differs');
      expect(await receipts()).toHaveLength(0);
      expect((await invoice()).status).toBe('SENT');

      expect(await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [order] })).toMatchObject({ posted: 1, failed: [] });
      const [receipt] = await receipts();
      expect(receipt.date.toISOString()).toBe('2026-07-22T00:00:00.000Z');
      expect(receipt.settlementJournalId).toBeTruthy();
      expect((await invoice()).status).toBe('PAID');
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBe(order.netReleased);
      expect(await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [order] })).toMatchObject({ posted: 0, alreadySettled: 1 });
      expect(await receipts()).toHaveLength(1);
      await assertTrialBalanced(s.orgId);
    } finally { await cleanupOrg(s.orgId); }
  });

  it('settles an Unpaid Shopee sale again after its receipt is voided, without repeating the fees', async () => {
    const s = await seedImportedOrder({ paymentMode: 'settlement_import' });
    try {
      const settle = (fee: number) => importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{
        orderId: 'ORD1', settlementDate: '2026-07-22', netReleased: s.gross - fee, charges: { commissionFee: fee },
      }] });
      expect(await settle(100)).toMatchObject({ posted: 1, failed: [] });
      const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, status: 'COMPLETED' } });
      await prisma.$transaction(tx => voidArPayment(tx, s.orgId, receipt.id, { date: new Date('2026-07-23') }));
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBe(0);

      expect(await settle(250)).toMatchObject({ posted: 1, failed: [] });
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBe(s.gross - 250);
      expect((await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' } })).status).toBe('PAID');
      await assertTrialBalanced(s.orgId);
    } finally { await cleanupOrg(s.orgId); }
  });

  it('keeps a shop while its Unpaid invoices still need a settlement import', async () => {
    const s = await seedImportedOrder({ paymentMode: 'settlement_import' });
    try {
      const remove = () => deleteShop(new NextRequest(`http://localhost/api/v1/integrations/${s.connectionId}`, {
        method: 'DELETE', headers: { 'x-org-id': s.orgId, 'x-user-id': s.userId, 'x-role-type': 'ADMIN' },
      }), { params: Promise.resolve({ id: s.connectionId }) });
      const refused = await remove();
      expect(refused.status).toBe(409);
      expect((await refused.json()).error).toContain('1 unpaid invoice waiting');
      expect(await prisma.ecommerceConnection.count({ where: { id: s.connectionId } })).toBe(1);

      await settleGross(s);
      expect((await remove()).ok).toBe(true);
    } finally { await cleanupOrg(s.orgId); }
  });

  it('records configured Paid Shopee sales immediately and leaves fees to a manual journal', async () => {
    const s = await seedImportedOrder({ paymentMode: 'direct', recordPayment: false });
    try {
      const invoice = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' } });
      expect(invoice).toMatchObject({ status: 'PAID', marketplacePaymentMode: 'DIRECT' });
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBe(s.gross);
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{
        orderId: 'ORD1', settlementDate: '2026-07-22', netReleased: s.gross - 100, charges: { commissionFee: 100 },
      }] });
      expect(result.posted).toBe(0);
      expect(result.failed[0]?.reason).toContain('manual payment journal');
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBe(s.gross);
    } finally { await cleanupOrg(s.orgId); }
  });

  it('keeps a posted Rp6.67 marketplace invoice and its journals unchanged when editing notes', async () => {
    const s = await seedImportedOrder({ recordPayment: false, line: { quantity: '3', unitPrice: '2.22', sourceLineAmount: '6.67' } });
    try {
      const role = await prisma.role.create({ data: { organizationId: s.orgId, name: 'Admin', roleType: 'ADMIN' } });
      await prisma.userOrganization.create({ data: { organizationId: s.orgId, userId: s.userId, roleId: role.id } });
      const invoice = await prisma.salesInvoice.findFirstOrThrow({
        where: { organizationId: s.orgId, poNumber: 'ORD1' }, include: { lines: true },
      });
      const arAccount = await prisma.account.findFirstOrThrow({ where: { organizationId: s.orgId, code: '1210' } });
      const initialJournalCount = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const line = invoice.lines[0];
      expect(invoice.status).toBe('SENT');
      expect(invoice.totalAmount.toFixed(2)).toBe('6.67');
      const { id, itemId, code, description, unit, taxable } = line;
      const inputLine = { itemId, code, description, unit, taxable, quantity: 3, price: 2.22, discountPct: 0 };
      const save = (notes: string, lines: unknown[]) => updateInvoice(new NextRequest(`http://localhost/api/v1/invoices/${invoice.id}`, {
        method: 'PUT',
        headers: { 'x-org-id': s.orgId, 'x-user-id': s.userId, 'x-role-type': 'ADMIN', 'content-type': 'application/json' },
        body: JSON.stringify({
          notes, lines, customerId: invoice.customerId, issueDate: invoice.issueDate,
          salesTypeId: invoice.salesTypeId, taxEnabled: false, taxRate: invoice.taxRate, taxInclusive: invoice.taxInclusive, discountPct: 0,
        }),
      }), { params: Promise.resolve({ id: invoice.id }) });
      for (const [index, lines] of [[{ ...inputLine, id }], [inputLine]].entries()) {
        const notes = `Delivery reference ${index + 1}`;
        const edited = await save(notes, lines);
        expect(edited.status, await edited.clone().text()).toBe(200);
        expect(await edited.json()).toMatchObject({
          notes, totalAmount: '6.67', postingJournalIds: invoice.postingJournalIds,
          lines: [{ id, lineSubtotal: '6.67' }],
        });
        expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(initialJournalCount);
        expect(await accountBalance(s.orgId, arAccount.id)).toBe(6.67);
      }
      const repriced = await save('Confirmed price change', [{ ...inputLine, id, price: 2.23 }]);
      expect(repriced.status, await repriced.clone().text()).toBe(200);
      expect(await repriced.json()).toMatchObject({ totalAmount: '6.69', lines: [{ lineSubtotal: '6.69' }] });
      expect(await accountBalance(s.orgId, arAccount.id)).toBe(6.69);
      await assertTrialBalanced(s.orgId);
    } finally { await cleanupOrg(s.orgId); }
  });

  it('keeps a Rp6.67 exported amount in the preview, invoice and GL, then posts the rounded fees against the payout', async () => {
    const s = await seedImportedOrder({ line: { quantity: '3', unitPrice: '2.22', sourceLineAmount: '6.67' } });
    try {
      expect(s.preview).toMatchObject({
        amountDifferences: 0, sourceTotal: 6.67, invoiceTotal: 6.67,
        orders: [{ status: 'create', sourceTotal: 6.67, invoiceTotal: 6.67, difference: 0 }],
      });
      const invoice = await prisma.salesInvoice.findFirstOrThrow({
        where: { organizationId: s.orgId, poNumber: 'ORD1' }, include: { lines: true },
      });
      expect(invoice.lines[0].lineSubtotal.toFixed(2)).toBe('6.67');
      expect(invoice.totalAmount.toFixed(2)).toBe('6.67');
      const saleLines = await prisma.journalLine.findMany({ where: { entryId: { in: invoice.postingJournalIds } } });
      expect(saleLines.find(line => line.description?.startsWith('Sales -'))?.credit.toFixed(2)).toBe('6.67');
      expect(saleLines.find(line => line.description?.startsWith('AR -'))?.debit.toFixed(2)).toBe('6.67');

      const receipt = await prisma.aRPayment.findFirstOrThrow({
        where: { organizationId: s.orgId, ecommerceConnectionId: s.connectionId }, include: { allocations: true },
      });
      expect(receipt.totalAmount.toFixed(2)).toBe('6.67');
      expect(receipt.allocations[0].amountApplied.toFixed(2)).toBe('6.67');
      const receiptLines = await prisma.journalLine.findMany({ where: { entryId: receipt.journalEntryId! } });
      expect(receiptLines.find(line => line.accountId === s.walletAccountId)?.debit.toFixed(2)).toBe('6.67');
      expect(receiptLines.find(line => line.description?.startsWith('AR settlement -'))?.credit.toFixed(2)).toBe('6.67');

      const order = {
        orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: '6.65',
        charges: { commissionFee: '0.005', serviceFee: '0.005' },
      };
      async function settle(netReleased: string) {
        const request = marketplaceRequest(s.orgId, s.userId, s.connectionId, 'settlement-import', {
          orders: [{ ...order, netReleased }],
        });
        const response = await submitSettlement(request, { params: Promise.resolve({ id: s.connectionId }) });
        expect(response.status).toBe(200);
        return response.json();
      }
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const mismatch = await settle('6.66');
      expect(mismatch.failed[0].reason).toContain('differs by Rp0.01 (statement Rp6.66, expected Rp6.65');
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      expect((await prisma.aRPayment.findUniqueOrThrow({ where: { id: receipt.id } })).settledAt).toBeNull();

      const result = await settle(order.netReleased);
      expect(result.failed).toEqual([]);
      expect(result.posted).toBe(1);
      const settled = await prisma.aRPayment.findUniqueOrThrow({ where: { id: receipt.id } });
      const payoutLines = await prisma.journalLine.findMany({ where: { entryId: settled.settlementJournalId! } });
      expect(payoutLines).toHaveLength(3);
      expect(payoutLines.filter(line => line.accountId !== s.walletAccountId).map(line => line.debit.toFixed(2))).toEqual(['0.01', '0.01']);
      expect(payoutLines.find(line => line.accountId === s.walletAccountId)?.credit.toFixed(2)).toBe('0.02');
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBe(6.65);
      await assertTrialBalanced(s.orgId, 'marketplace rounding');
    } finally { await cleanupOrg(s.orgId); }
  });

  it('requires mapped Shopee fees and an exact settlement balance before posting', async () => {
    const s = await seedImportedOrder();
    try {
      const fee = await createExpenseAccount(s.orgId, `6199-${tag()}`, 'Free Shipping XTRA');
      const order = { orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: s.gross - 10_000, charges: { freeShippingXtraFee: 10_000 }, requireMappedCharges: true };
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const missing = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [order] });
      expect(missing.failed[0].reason).toContain('freeShippingXtraFee');
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      const mapping = conn.mappings as Record<string, Record<string, string>>;
      await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: { mappings: { ...mapping, fees: { ...mapping.fees, freeShippingXtraAccountId: fee } } } });
      const difference = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ ...order, netReleased: order.netReleased - 1 }] });
      expect(difference.failed[0].reason).toContain('review the source documents');
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [order] });
      expect(result.posted).toBe(1);
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(s.gross - 10_000, 2);
      await assertTrialBalanced(s.orgId, 'strict Shopee settlement');
    } finally { await cleanupOrg(s.orgId); }
  });
  it('posts a marketplace rounding difference of up to Rp5 to the rounding account and still refuses larger gaps', async () => {
    const s = await seedImportedOrder();
    try {
      const fee = await createExpenseAccount(s.orgId, `6199-${tag()}`, 'Free Shipping XTRA');
      const rounding = await createExpenseAccount(s.orgId, `5900-${tag()}`, 'Rounding Difference');
      const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      const mapping = conn.mappings as Record<string, Record<string, string>>;
      await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: { mappings: { ...mapping, fees: { ...mapping.fees, freeShippingXtraAccountId: fee }, others: { roundingAccountId: rounding } } } });
      const order = { orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: s.gross - 10_000, charges: { freeShippingXtraFee: 10_000 }, requireMappedCharges: true };
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const tooLarge = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ ...order, netReleased: order.netReleased - 6 }] });
      expect(tooLarge.failed[0].reason).toContain('differs by Rp6.00');
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ ...order, netReleased: order.netReleased - 2 }] });
      expect(result.failed).toEqual([]);
      expect(result.posted).toBe(1);
      expect(await accountBalance(s.orgId, rounding)).toBe(2);
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(s.gross - 10_002, 2);
      await assertTrialBalanced(s.orgId, 'settlement rounding');
    } finally { await cleanupOrg(s.orgId); }
  });

  it('posts grouped fees as one line per account, and a detailed fee line to its own account', async () => {
    async function settleWith(feeBreakdown: 'grouped' | 'detailed') {
      const s = await seedImportedOrder();
      const ams = await createExpenseAccount(s.orgId, `6104-${tag()}`, 'AMS Commission');
      const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      const mapping = conn.mappings as Record<string, unknown>;
      await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: { mappings: { ...mapping, feeBreakdown, feeLines: { amsCommissionFee: ams } } as Prisma.InputJsonValue } });
      const charges = { commissionFee: 10_000, amsCommissionFee: 4_000, orderProcessingFee: 1_000 };
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: s.gross - 15_000, charges, requireMappedCharges: true }] });
      expect(result.failed).toEqual([]);
      const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, ecommerceConnectionId: s.connectionId } });
      const lines = await prisma.journalLine.findMany({ where: { entryId: receipt.settlementJournalId! } });
      const platformFee = (mapping.fees as Record<string, string>).platformFeeAccountId;
      await assertTrialBalanced(s.orgId, `fee breakdown ${feeBreakdown}`);
      return { s, ams, lines, platformFee };
    }
    const grouped = await settleWith('grouped');
    try {
      const fee = grouped.lines.filter(line => line.accountId === grouped.platformFee);
      expect(fee.map(line => line.debit.toFixed(2))).toEqual(['15000.00']);
      expect(fee[0].description).toContain('Service and Additional Platform');
      expect(grouped.lines.some(line => line.accountId === grouped.ams)).toBe(false);
    } finally { await cleanupOrg(grouped.s.orgId); }
    const detailed = await settleWith('detailed');
    try {
      expect(detailed.lines.find(line => line.accountId === detailed.platformFee)?.debit.toFixed(2)).toBe('11000.00');
      const ams = detailed.lines.find(line => line.accountId === detailed.ams);
      expect(ams?.debit.toFixed(2)).toBe('4000.00');
      expect(ams?.description).toContain('AMS (affiliate) commission');
      expect(await accountBalance(detailed.s.orgId, detailed.s.walletAccountId)).toBeCloseTo(detailed.s.gross - 15_000, 2);
    } finally { await cleanupOrg(detailed.s.orgId); }
  });

  it('posts a taxable shipment, later settlement and received return in their respective months', async () => {
    const s = await seedImportedOrder({ tax: true, shipmentDate: '2026-01-31' });
    try {
      const invoice = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' }, include: { lines: true } });
      expect(Number(invoice.subtotal)).toBe(500_000);
      expect(Number(invoice.taxAmount)).toBe(55_000);
      expect(Number(invoice.totalAmount)).toBe(555_000);
      const entries = await prisma.journalEntry.findMany({ where: { id: { in: invoice.postingJournalIds } }, include: { lines: true } });
      expect(entries.every(e => e.date.toISOString().startsWith('2026-01-31'))).toBe(true);
      const lines = entries.flatMap(e => e.lines);
      const line = (prefix: string) => lines.find(l => l.description?.startsWith(prefix));
      expect(Number(line('Sales -')?.credit)).toBe(500_000);
      expect(Number(line('Output tax -')?.credit)).toBe(55_000);
      expect(Number(line('COGS -')?.debit)).toBe(250_000);
      expect(Number(line('Inventory reduction -')?.credit)).toBe(250_000);
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(555_000, 2);
      const count = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const completed = await importMarketplaceOrders(s.orgId, s.userId, s.connectionId, [{
        orderNo: 'ORD1', issueDate: '2026-02-05', shipmentDate: '2026-01-31', orderStatus: 'Completed',
        lines: [{ itemId: invoice.lines[0].itemId!, description: 'Stocked Product', sku: 'SKU-STK', quantity: 5, unitPrice: 100_000 }],
      }], { recordPayment: true });
      expect(completed.skipped).toBe(1);
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(count);
      const settlement = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-02-10', netReleased: 545_000, charges: { serviceFee: 10_000 } }] });
      expect(settlement.posted).toBe(1);
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(545_000, 2);
      const connection = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      const bankGl = await prisma.account.create({ data: { organizationId: s.orgId, code: `1120-${tag()}`, name: 'Settlement Bank', type: 'ASSET', normalSide: 'DEBIT', isActive: true, isPostable: true } });
      const bank = await prisma.bankAccount.create({ data: { organizationId: s.orgId, name: 'Settlement Bank', code: bankGl.code } });
      const headers = { 'x-org-id': s.orgId, 'x-user-id': s.userId, 'x-role-type': 'ADMIN', 'content-type': 'application/json' };
      const transferResponse = await createBankTransaction(new NextRequest('http://localhost/api/v1/bank-transactions', { method: 'POST', headers, body: JSON.stringify({
        bankAccountId: connection.holdingAccountId, toBankAccountId: bank.id, type: 'TRANSFER', amount: 545_000, date: '2026-02-12', description: 'Marketplace withdrawal',
      }) }));
      expect(transferResponse.status).toBe(201);
      const transfer = await transferResponse.json();
      const statement = await prisma.bankStatement.create({ data: { organizationId: s.orgId, bankAccountId: bank.id, filename: 'synthetic.csv', lines: { create: [{ date: new Date('2026-02-12'), description: 'Marketplace payout', amount: 545_000 }] } }, include: { lines: true } });
      const matchResponse = await autoMatchStatement(new NextRequest(`http://localhost/api/v1/bank-statements/match?statementId=${statement.id}`, { method: 'POST', headers }));
      expect(matchResponse.status).toBe(200);
      expect(await matchResponse.json()).toMatchObject({ matched: 1, unmatched: 0 });
      expect((await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: statement.lines[0].id } })).matchedTxId).toBe(transfer.id);
      expect(await accountBalance(s.orgId, bankGl.id)).toBeCloseTo(545_000, 2);
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(0, 2);
      const source = invoice.lines[0];
      const returned = await prisma.$transaction(async tx => {
        const sr = await tx.salesReturn.create({ data: { organizationId: s.orgId, number: 'SR-CROSS-MONTH', customerId: invoice.customerId, invoiceId: invoice.id,
          returnDate: new Date('2026-03-02'), status: 'APPROVED', subtotal: invoice.subtotal, taxAmount: invoice.taxAmount, totalAmount: invoice.totalAmount,
          lines: { create: [{ lineNo: 1, sourceInvoiceLineId: source.id, itemId: source.itemId, qtySold: source.quantity, qtyReturn: source.quantity, price: source.price, goodsReceived: true }] } } });
        await postSalesReturnOnApproval(tx, sr.id);
        const cn = await tx.creditNote.create({ data: { organizationId: s.orgId, number: 'CN-CROSS-MONTH', customerId: invoice.customerId,
          sourceInvoiceId: invoice.id, salesReturnId: sr.id, date: new Date('2026-03-03'), settlementType: 'REFUND', settlementAccountId: s.walletAccountId,
          status: 'APPLIED', amount: invoice.totalAmount, taxAmount: invoice.taxAmount, applyTax: true } });
        await postCreditNoteOnApply(tx, cn.id);
        return { sr, cn };
      });
      const stock = await prisma.inventoryLedgerEntry.findMany({ where: { organizationId: s.orgId, documentId: returned.sr.id } });
      expect(stock.reduce((n, row) => n + Number(row.qtyIn), 0)).toBe(5);
      const returnJournal = await prisma.journalEntry.findUniqueOrThrow({ where: { id: (await prisma.salesReturn.findUniqueOrThrow({ where: { id: returned.sr.id } })).journalEntryId! }, include: { lines: true } });
      expect(returnJournal.date.toISOString().slice(0, 10)).toBe('2026-03-02');
      expect(Number(returnJournal.lines.find(l => l.description?.startsWith('Inventory restock'))?.debit)).toBe(250_000);
      expect(Number(returnJournal.lines.find(l => l.description?.startsWith('COGS reversal'))?.credit)).toBe(250_000);
      const cn = await prisma.creditNote.findUniqueOrThrow({ where: { id: returned.cn.id } });
      const noteJournal = await prisma.journalEntry.findUniqueOrThrow({ where: { id: cn.journalEntryId! }, include: { lines: true } });
      expect(noteJournal.date.toISOString().slice(0, 10)).toBe('2026-03-03');
      expect(Number(noteJournal.lines.find(l => l.description?.startsWith('Sales return'))?.debit)).toBe(500_000);
      expect(Number(noteJournal.lines.find(l => l.description?.startsWith('Output tax reversal'))?.debit)).toBe(55_000);
      expect((await importSettlement(s.orgId, s.userId, s.connectionId, laterRefund(cn.number, 555_000))).posted).toBe(1);
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(-555_000, 2);
      await assertTrialBalanced(s.orgId, 'cross-month taxable return');
    } finally { await cleanupOrg(s.orgId); }
  });
  it('serializes concurrent matching, handles separate partial refunds and replay', async () => {
    const s = await seedImportedOrder();
    try {
      await settleGross(s);
      const { notes } = await makeRefund(s, [s.gross / 2, s.gross / 2]);
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const input = laterRefund(notes[0].number, s.gross / 2);
      const [a, b] = await Promise.all([importSettlement(s.orgId, s.userId, s.connectionId, input), importSettlement(s.orgId, s.userId, s.connectionId, input)]);
      expect(a.failed).toEqual([]); expect(b.failed).toEqual([]);
      expect(a.posted + b.posted).toBe(1); expect(a.alreadySettled + b.alreadySettled).toBe(1);
      expect((await importSettlement(s.orgId, s.userId, s.connectionId, laterRefund(notes[1].number, s.gross / 2))).posted).toBe(1);
      expect((await importSettlement(s.orgId, s.userId, s.connectionId, input)).alreadySettled).toBe(1);
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      const linked = await prisma.creditNote.findMany({ where: { id: { in: notes.map(n => n.id) } } });
      expect(linked.every(n => !!n.marketplaceRefundReceiptId)).toBe(true);
      await assertTrialBalanced(s.orgId, 'partial refunds');
    } finally { await cleanupOrg(s.orgId); }
  });
  it('never both voids and reconciles the same refund during a race', async () => {
    const s = await seedImportedOrder();
    try {
      await settleGross(s);
      const { notes: [note] } = await makeRefund(s, [s.gross]);
      const [reconcile, voided] = await Promise.allSettled([
        importSettlement(s.orgId, s.userId, s.connectionId, laterRefund(note.number, s.gross)),
        prisma.$transaction(tx => voidCreditNote(tx, s.orgId, note.id, { date: new Date('2026-07-04') })),
      ]);
      const current = await prisma.creditNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(current.status === 'VOID' && !!current.marketplaceRefundReceiptId).toBe(false);
      expect((current.status === 'VOID') !== !!current.marketplaceRefundReceiptId).toBe(true);
      if (current.status === 'VOID') {
        expect(voided.status).toBe('fulfilled');
        expect(reconcile.status === 'fulfilled' && reconcile.value.failed.length).toBeTruthy();
      } else {
        expect(voided.status).toBe('rejected');
        expect(reconcile.status === 'fulfilled' && reconcile.value.posted).toBe(1);
      }
      await assertTrialBalanced(s.orgId, 'refund versus void');
    } finally { await cleanupOrg(s.orgId); }
  });
  it('rejects refund notes from another company, invoice or wallet', async () => {
    const s = await seedImportedOrder();
    const other = await seedImportedOrder();
    try {
      await settleGross(s);
      const { notes: [foreign] } = await makeRefund(other, [other.gross]);
      const { notes: [note] } = await makeRefund(s, [s.gross]);
      const otherInvoice = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: other.orgId, poNumber: 'ORD1' } });
      const rejected = async (number: string) => {
        const result = await importSettlement(s.orgId, s.userId, s.connectionId, laterRefund(number, s.gross));
        expect(result.failed).toHaveLength(1); expect(result.posted).toBe(0);
      };
      await rejected(foreign.number);
      await prisma.creditNote.update({ where: { id: note.id }, data: { sourceInvoiceId: otherInvoice.id } });
      await rejected(note.number);
      const original = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' } });
      await prisma.creditNote.update({ where: { id: note.id }, data: { sourceInvoiceId: original.id, settlementAccountId: other.walletAccountId } });
      await rejected(note.number);
      expect((await prisma.creditNote.findUniqueOrThrow({ where: { id: note.id } })).marketplaceRefundReceiptId).toBeNull();
    } finally { await cleanupOrg(s.orgId); await cleanupOrg(other.orgId); }
  });
  it('rejects a statement date in a closed period without stamping or posting the receipt', async () => {
    const s = await seedImportedOrder();
    try {
      await prisma.accountingPeriod.create({ data: {
        organizationId: s.orgId, name: 'Closed July 2026', startDate: new Date('2026-07-01T00:00:00Z'),
        endDate: new Date('2026-07-31T00:00:00Z'), status: 'CLOSED',
      } });
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, {
        orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross, charges: {} }],
      });
      expect(result.failed[0].reason).toContain('closed/locked');
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, ecommerceConnectionId: s.connectionId } });
      expect(receipt.settledAt).toBeNull();
    } finally { await cleanupOrg(s.orgId); }
  });
  it.each([
    { goodsReceived: true, settled: true },
    { goodsReceived: false, settled: true },
    { goodsReceived: true, settled: false },
  ])('reconciles a return/cancellation (goods received: $goodsReceived, payout already settled: $settled)', async ({ goodsReceived, settled }) => {
    const s = await seedImportedOrder();
    try {
      if (settled) {
        const payout = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: s.gross, charges: {} }] });
        expect(payout.failed).toEqual([]);
      }
      const invoice = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD1' }, include: { lines: true } });
      const source = invoice.lines[0];
      const returnId = await prisma.$transaction(async tx => {
        const sr = await tx.salesReturn.create({ data: {
          organizationId: s.orgId, number: 'SR-MARKETPLACE', customerId: invoice.customerId, invoiceId: invoice.id,
          returnDate: new Date('2026-06-10'), status: 'APPROVED', subtotal: invoice.subtotal, taxAmount: invoice.taxAmount, totalAmount: invoice.totalAmount,
          lines: { create: [{ lineNo: 1, sourceInvoiceLineId: source.id, itemId: source.itemId, qtySold: source.quantity, qtyReturn: source.quantity, price: source.price, goodsReceived }] },
        } });
        await postSalesReturnOnApproval(tx, sr.id);
        return sr.id;
      });
      const note = await prisma.$transaction(async tx => {
        const cn = await tx.creditNote.create({ data: {
          organizationId: s.orgId, number: 'CN-MARKETPLACE', customerId: invoice.customerId, sourceInvoiceId: invoice.id, salesReturnId: returnId,
          date: new Date('2026-06-10'), settlementType: 'REFUND', settlementAccountId: s.walletAccountId,
          status: 'APPLIED', amount: invoice.totalAmount, taxAmount: invoice.taxAmount, applyTax: invoice.taxEnabled,
        } });
        await postCreditNoteOnApply(tx, cn.id);
        return cn;
      });
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(0, 2);
      const returnStock = await prisma.inventoryLedgerEntry.findMany({ where: { organizationId: s.orgId, documentId: returnId } });
      expect(returnStock.reduce((sum, l) => sum + Number(l.qtyIn), 0)).toBe(goodsReceived ? 5 : 0);
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const input = { orders: [{ orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: settled ? -s.gross : 0, charges: { refund: s.gross }, refundOnly: settled, refundCreditNoteNumbers: [note.number] }] };
      const reconciled = await importSettlement(s.orgId, s.userId, s.connectionId, input);
      expect(reconciled.failed).toEqual([]);
      expect(reconciled.posted).toBe(1);
      expect((await importSettlement(s.orgId, s.userId, s.connectionId, input)).alreadySettled).toBe(1);
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before + (settled ? 0 : 1));
      const linked = await prisma.creditNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(linked.marketplaceRefundReceiptId).toBeTruthy();
      await expect(prisma.$transaction(tx => voidCreditNote(tx, s.orgId, note.id, { date: new Date('2026-06-11') }))).rejects.toThrow('reconciled');
      await assertTrialBalanced(s.orgId, 'refund after settlement');
    } finally { await cleanupOrg(s.orgId); }
  });
  it('happy path: settles ORD1, posts a balanced entry, stamps the receipt', async () => {
    const s = await seedImportedOrder();

    // Wallet currently holds the gross X (②'s receipt debited it).
    expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(s.gross, 2);

    const commissionFee = 40_000;
    const serviceFee = 10_000;
    const netReleased = s.gross - commissionFee - serviceFee; // 450_000

    const result = await importSettlement(s.orgId, s.userId, s.connectionId, {
      orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased, charges: { commissionFee, serviceFee } }],
    });

    expect(result.posted).toBe(1);
    expect(result.alreadySettled).toBe(0);
    expect(result.skipped).toHaveLength(0);

    await assertTrialBalanced(s.orgId, 'settlement happy path');

    // The receipt is now stamped settled with a journal link.
    const receipt = await prisma.aRPayment.findFirst({
      where: { organizationId: s.orgId, status: 'COMPLETED' },
      select: { settledAt: true, settlementJournalId: true },
    });
    expect(receipt?.settledAt).toBeTruthy();
    expect(receipt?.settlementJournalId).toBeTruthy();
    const settlementJournal = await prisma.journalEntry.findUniqueOrThrow({ where: { id: receipt!.settlementJournalId! } });
    expect(settlementJournal.date.toISOString()).toBe('2026-07-01T00:00:00.000Z');

    // After settlement the wallet's net balance equals the net released.
    expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(netReleased, 2);

    await cleanupOrg(s.orgId);
  });

  it('splits PPN out of platform fees into input tax when the shop says fees include PPN (#244)', async () => {
    const s = await seedImportedOrder();
    try {
      const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      const mapping = conn.mappings as { fees: { platformFeeAccountId: string; affiliateFeeAccountId: string } };
      const inputTax = await prisma.account.create({ data: {
        organizationId: s.orgId, code: `1400-${tag()}`, name: 'PPN Masukan', type: 'ASSET', normalSide: 'DEBIT', isActive: true, isPostable: true,
      } });
      await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: {
        mappings: { ...mapping, tax: { feesIncludePpn: true, inputTaxAccountId: inputTax.id } } as Prisma.InputJsonValue,
      } });

      // Commission 11,100 = 10,000 + 1,100 PPN; affiliate 5,550 = 5,000 + 550;
      // transaction fee 1,000 = 900.90 + 99.10 (rounded per fee, so it adds up).
      const charges = { commissionFee: 11_100, serviceFee: 5_550, transactionFee: 1_000 };
      const netReleased = s.gross - 11_100 - 5_550 - 1_000;
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, {
        orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased, charges }],
      });
      expect(result).toMatchObject({ posted: 1, failed: [] });

      const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, status: 'COMPLETED' } });
      const entry = await prisma.journalEntry.findUniqueOrThrow({ where: { id: receipt.settlementJournalId! }, include: { lines: true } });
      const byAccount = (id: string) => entry.lines.filter(l => l.accountId === id).reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0);
      expect(byAccount(mapping.fees.platformFeeAccountId)).toBeCloseTo(10_000 + 900.90, 2);
      expect(byAccount(mapping.fees.affiliateFeeAccountId)).toBeCloseTo(5_000, 2);
      expect(byAccount(inputTax.id)).toBeCloseTo(1_100 + 550 + 99.10, 2);
      // The wallet still releases exactly the statement amount.
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(netReleased, 2);
      await assertTrialBalanced(s.orgId, 'fee PPN split');
    } finally { await cleanupOrg(s.orgId); }
  });

  it('refuses a fee-PPN settlement without a usable input tax account and posts nothing', async () => {
    const s = await seedImportedOrder();
    try {
      const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      const expense = await createExpenseAccount(s.orgId, `6199-${tag()}`, 'Not an asset');
      for (const tax of [{ feesIncludePpn: true }, { feesIncludePpn: true, inputTaxAccountId: expense }]) {
        await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: {
          mappings: { ...(conn.mappings as object), tax } as Prisma.InputJsonValue,
        } });
        await expect(importSettlement(s.orgId, s.userId, s.connectionId, {
          orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross - 11_100, charges: { commissionFee: 11_100 } }],
        })).rejects.toThrow(/input tax \(PPN Masukan\) asset account/);
      }
      const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, status: 'COMPLETED' } });
      expect(receipt.settlementJournalId).toBeNull();
    } finally { await cleanupOrg(s.orgId); }
  });

  it('settles against the receipt account after the shop account changes', async () => {
    const s = await seedImportedOrder();
    const newWallet = await prisma.bankAccount.create({ data: { organizationId: s.orgId, name: 'New marketplace wallet', bankName: 'New marketplace wallet' } });
    await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: { holdingAccountId: newWallet.id } });
    const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: s.gross - 10_000, charges: { serviceFee: 10_000 } }] });
    expect(result.posted).toBe(1);
    expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(s.gross - 10_000, 2);
    await assertTrialBalanced(s.orgId, 'settlement after account change');
    await cleanupOrg(s.orgId);
  });

  it('flags a legacy receipt for review without posting or changing its balance', async () => {
    const s = await seedImportedOrder();
    const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, ecommerceConnectionId: s.connectionId } });
    await prisma.aRPayment.update({ where: { id: receipt.id }, data: { source: 'MANUAL', ecommerceConnectionId: null, marketplaceOrderNo: null } });
    const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });

    const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-06-15', netReleased: s.gross - 10_000, charges: { serviceFee: 10_000 } }] });

    expect(result.posted).toBe(0);
    expect(result.skipped).toEqual([]);
    expect(result.failed).toEqual([{ orderId: 'ORD1', reason: expect.stringContaining('review its provenance') }]);
    expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
    expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(s.gross, 2);
    expect((await prisma.aRPayment.findUniqueOrThrow({ where: { id: receipt.id } })).settledAt).toBeNull();
    await cleanupOrg(s.orgId);
  });

  it('unmatched: an unimported order is skipped and posts nothing', async () => {
    const s = await seedImportedOrder();
    const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });

    const result = await importSettlement(s.orgId, s.userId, s.connectionId, {
      orders: [{ orderId: 'NOPE', settlementDate: '2026-06-15', netReleased: 123_456, charges: { commissionFee: 1000 } }],
    });

    expect(result.posted).toBe(0);
    expect(result.alreadySettled).toBe(0);
    expect(result.skipped).toEqual([{ orderId: 'NOPE', netReleased: 123_456 }]);

    const after = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
    expect(after).toBe(before);

    // ②'s receipt remains unsettled.
    const receipt = await prisma.aRPayment.findFirst({
      where: { organizationId: s.orgId, status: 'COMPLETED' },
      select: { settledAt: true },
    });
    expect(receipt?.settledAt).toBeNull();

    await cleanupOrg(s.orgId);
  });

  it('failed bucket: bad order (no adjustment account, unbalanced) is isolated; good order in its own connection still posts', async () => {
    // BAD org: connection has NO adjustmentAccountId — seeded without exp3 in mappings.
    const badOrg = await createTestOrg();
    await prisma.organization.update({ where: { id: badOrg.orgId }, data: { taxEnabled: false } });
    const badUserId = await createUser();
    const badCustomerId = await createCustomer(badOrg.orgId);
    const badBankId = await createWalletBank(badOrg.orgId);
    const badFeeAcct = await createExpenseAccount(badOrg.orgId, `6201-${tag()}`, 'Platform Fee Bad');

    const badConn = await prisma.ecommerceConnection.create({
      data: {
        organizationId: badOrg.orgId,
        platform: 'TIKTOK',
        shopName: `BadShop-${tag()}`,
        customerId: badCustomerId,
        holdingAccountId: badBankId,
        // No adjustmentAccountId in fees — plug will be required and will throw.
        mappings: {
          fees: {
            platformFeeAccountId: badFeeAcct,
            // adjustmentAccountId deliberately omitted
          },
          shipping: {},
          others: {},
        } as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    const badItemId = await createStockedItem(badOrg.orgId, 50_000, 50);

    // Gross X = 100_000. We will pass netReleased = 80_000 (N) and a fee of 5_000 only.
    // wallet credit = X − N = 20_000; fee debit = 5_000 → plug = 15_000 (imbalance).
    // With no adjustment account, this THROWS, landing in failed[].
    const badOrder: ImportOrder = {
      orderNo: 'BAD-ORD',
      issueDate: '2026-06-01',
      lines: [{ itemId: badItemId, description: 'Bad Product', sku: 'SKU-BAD', quantity: 1, unitPrice: 100_000 }],
    };
    const badImport = await importMarketplaceOrders(badOrg.orgId, badUserId, badConn.id, [badOrder], {
      recordPayment: true,
    });
    expect(badImport.created).toBe(1);

    // GOOD org: separate connection WITH an adjustment account, numbers balance perfectly.
    const goodOrg = await createTestOrg();
    await prisma.organization.update({ where: { id: goodOrg.orgId }, data: { taxEnabled: false } });
    const goodUserId = await createUser();
    const goodCustomerId = await createCustomer(goodOrg.orgId);
    const goodBankId = await createWalletBank(goodOrg.orgId);
    const goodFeeAcct = await createExpenseAccount(goodOrg.orgId, `6301-${tag()}`, 'Platform Fee Good');
    const goodAdjAcct = await createExpenseAccount(goodOrg.orgId, `6302-${tag()}`, 'Adj Good');

    const goodConn = await prisma.ecommerceConnection.create({
      data: {
        organizationId: goodOrg.orgId,
        platform: 'TIKTOK',
        shopName: `GoodShop-${tag()}`,
        customerId: goodCustomerId,
        holdingAccountId: goodBankId,
        mappings: {
          fees: {
            platformFeeAccountId: goodFeeAcct,
            adjustmentAccountId: goodAdjAcct,
          },
          shipping: {},
          others: {},
        } as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    const goodItemId = await createStockedItem(goodOrg.orgId, 50_000, 50);
    // Gross X = 100_000, fee = 20_000, net = 80_000 → wallet credit = 20_000, fee debit = 20_000 → balanced, no plug.
    const goodOrder: ImportOrder = {
      orderNo: 'GOOD-ORD',
      issueDate: '2026-06-01',
      lines: [{ itemId: goodItemId, description: 'Good Product', sku: 'SKU-GOOD', quantity: 1, unitPrice: 100_000 }],
    };
    const goodImport = await importMarketplaceOrders(goodOrg.orgId, goodUserId, goodConn.id, [goodOrder], {
      recordPayment: true,
    });
    expect(goodImport.created).toBe(1);

    // Settle both in one importSettlement call — bad on badOrg's connection, good on goodOrg's.
    // We call importSettlement twice (one per org/connection) and bundle results to verify isolation.
    const badResult = await importSettlement(badOrg.orgId, badUserId, badConn.id, {
      orders: [
        // bad: plug = 15_000 but no adjustment account → throws → lands in failed[]
        { orderId: 'BAD-ORD', settlementDate: '2026-06-15', netReleased: 80_000, charges: { commissionFee: 5_000 }, requireMappedCharges: false },
      ],
    });

    const goodResult = await importSettlement(goodOrg.orgId, goodUserId, goodConn.id, {
      orders: [
        // good: fee = 20_000, net = 80_000, X − N = 20_000 → perfectly balanced
        { orderId: 'GOOD-ORD', settlementDate: '2026-06-15', netReleased: 80_000, charges: { commissionFee: 20_000 } },
      ],
    });

    // Bad order ended up in failed[], not posted/skipped.
    expect(badResult.posted).toBe(0);
    expect(badResult.alreadySettled).toBe(0);
    expect(badResult.skipped).toHaveLength(0);
    expect(badResult.failed).toHaveLength(1);
    expect(badResult.failed[0].orderId).toBe('BAD-ORD');
    expect(badResult.failed[0].reason).toMatch(/does not balance|no adjustment account/i);

    // Good order posted correctly.
    expect(goodResult.posted).toBe(1);
    expect(goodResult.alreadySettled).toBe(0);
    expect(goodResult.skipped).toHaveLength(0);
    expect(goodResult.failed).toHaveLength(0);

    // Trial balance holds for both orgs.
    await assertTrialBalanced(badOrg.orgId, 'failed-bucket bad org');
    await assertTrialBalanced(goodOrg.orgId, 'failed-bucket good org');

    // Bad org's receipt remains unsettled (the transaction rolled back).
    const badReceipt = await prisma.aRPayment.findFirst({
      where: { organizationId: badOrg.orgId, status: 'COMPLETED' },
      select: { settledAt: true },
    });
    expect(badReceipt?.settledAt).toBeNull();

    // Good org's receipt is stamped.
    const goodReceipt = await prisma.aRPayment.findFirst({
      where: { organizationId: goodOrg.orgId, status: 'COMPLETED' },
      select: { settledAt: true, settlementJournalId: true },
    });
    expect(goodReceipt?.settledAt).toBeTruthy();
    expect(goodReceipt?.settlementJournalId).toBeTruthy();

    await cleanupOrg(badOrg.orgId);
    await cleanupOrg(goodOrg.orgId);
  });

  it('idempotent: settling ORD1 twice is a no-op the second time', async () => {
    const s = await seedImportedOrder();
    const commissionFee = 40_000;
    const serviceFee = 10_000;
    const netReleased = s.gross - commissionFee - serviceFee;
    const payload = {
      orders: [{ orderId: 'ORD1', settlementDate: '2026-06-15', netReleased, charges: { commissionFee, serviceFee } }],
    };

    const first = await importSettlement(s.orgId, s.userId, s.connectionId, payload);
    expect(first.posted).toBe(1);

    const jeAfterFirst = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
    const walletAfterFirst = await accountBalance(s.orgId, s.walletAccountId);

    const second = await importSettlement(s.orgId, s.userId, s.connectionId, payload);
    expect(second.posted).toBe(0);
    expect(second.alreadySettled).toBe(1);
    expect(second.skipped).toHaveLength(0);

    // No second settlement entry was posted; GL is unchanged.
    const jeAfterSecond = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
    expect(jeAfterSecond).toBe(jeAfterFirst);
    expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(walletAfterFirst, 2);

    await assertTrialBalanced(s.orgId, 'settlement idempotent');
    await cleanupOrg(s.orgId);
  });
});

describe('manual fee recording (#222)', () => {
  /** Switch the shop to manual fee recording, mapping PPh 22 and seller discount accounts. */
  async function useManualFees(s: ImportedOrder, options: { dropFeeAccounts?: boolean } = {}) {
    const pph22 = await prisma.account.create({
      data: { organizationId: s.orgId, code: `1450-${tag()}`, name: 'Prepaid PPh 22', type: 'ASSET', normalSide: 'DEBIT', isActive: true, isPostable: true },
      select: { id: true },
    });
    const discount = await createExpenseAccount(s.orgId, `6105-${tag()}`, 'Seller Discount');
    const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
    const mapping = conn.mappings as Record<string, Record<string, string>>;
    const { platformFeeAccountId, affiliateFeeAccountId, ...otherFees } = mapping.fees;
    const fees = options.dropFeeAccounts ? otherFees : mapping.fees;
    await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: { mappings: {
      ...mapping, feeRecording: 'manual',
      fees: { ...fees, sellerDiscountAccountId: discount },
      others: { ...mapping.others, withholdingTaxAccountId: pph22.id },
    } as Prisma.InputJsonValue } });
    return { pph22: pph22.id, discount, platformFee: platformFeeAccountId, affiliateFee: affiliateFeeAccountId };
  }

  const settlementLines = async (s: ImportedOrder, orderId = 'ORD1') => {
    const invoice = await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: orderId }, select: { id: true } });
    const receipt = await prisma.aRPayment.findFirstOrThrow({ where: { organizationId: s.orgId, allocations: { some: { invoiceId: invoice.id } } } });
    const entry = receipt.settlementJournalId ? await prisma.journalEntry.findUniqueOrThrow({ where: { id: receipt.settlementJournalId }, include: { lines: true } }) : null;
    return { receipt, entry, lines: entry?.lines ?? [] };
  };

  it('leaves platform fees in the wallet, still posts PPh 22 and discounts, and reports the fees to journal', async () => {
    const s = await seedImportedOrder();
    try {
      const accounts = await useManualFees(s);
      const charges = { commissionFee: 40_000, serviceFee: 10_000, customTax: 2_500, sellerPromotion: 5_000 };
      const netReleased = s.gross - 57_500;
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased, charges, requireMappedCharges: true }] });
      expect(result).toMatchObject({ feeRecording: 'manual', feesToJournal: '50000.00', posted: 1, failed: [] });

      const { receipt, entry, lines } = await settlementLines(s);
      expect(receipt.settledAt).toBeTruthy();
      expect(entry?.memo).toContain('fees Rp50000.00 to journal manually');
      expect(lines.some(line => line.accountId === accounts.platformFee || line.accountId === accounts.affiliateFee)).toBe(false);
      expect(lines.find(line => line.accountId === accounts.pph22)?.debit.toFixed(2)).toBe('2500.00');
      expect(lines.find(line => line.accountId === accounts.discount)?.debit.toFixed(2)).toBe('5000.00');
      expect(lines.find(line => line.accountId === s.walletAccountId)?.credit.toFixed(2)).toBe('7500.00');
      // The wallet keeps the payout plus the fees until the user's journal.
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(netReleased + 50_000, 2);
      expect(await accountBalance(s.orgId, accounts.platformFee)).toBe(0);
      await assertTrialBalanced(s.orgId, 'manual fee settlement');

      // The user's weekly payment journal brings the wallet to the real payout.
      await prisma.$transaction(tx => postJournalEntry(tx, {
        organizationId: s.orgId, date: new Date('2026-07-05T00:00:00.000Z'), memo: 'Shopee fees week 27', source: 'MANUAL',
        lines: [
          { accountId: accounts.platformFee, description: 'Platform fees', debit: 50_000, credit: 0 },
          { accountId: s.walletAccountId, description: 'Platform fees', debit: 0, credit: 50_000 },
        ],
      }));
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(netReleased, 2);
      await assertTrialBalanced(s.orgId, 'manual fee journal');
    } finally { await cleanupOrg(s.orgId); }
  });

  it('still refuses a statement that does not add up', async () => {
    const s = await seedImportedOrder();
    try {
      await useManualFees(s);
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{
        orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross - 40_001, charges: { commissionFee: 40_000 }, requireMappedCharges: true,
      }] });
      expect(result.posted).toBe(0);
      expect(result.feesToJournal).toBe('0.00');
      expect(result.failed[0].reason).toContain('differs by Rp1.00');
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      expect((await settlementLines(s)).receipt.settledAt).toBeNull();
    } finally { await cleanupOrg(s.orgId); }
  });

  it('does not post fees again when the shop switches to automatic and the statement is re-imported', async () => {
    const s = await seedImportedOrder();
    try {
      const accounts = await useManualFees(s);
      const payload = { orders: [{ orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross - 42_500, charges: { commissionFee: 40_000, customTax: 2_500 }, requireMappedCharges: true }] };
      expect(await importSettlement(s.orgId, s.userId, s.connectionId, payload)).toMatchObject({ posted: 1, feesToJournal: '40000.00' });
      const conn = await prisma.ecommerceConnection.findUniqueOrThrow({ where: { id: s.connectionId } });
      await prisma.ecommerceConnection.update({ where: { id: s.connectionId }, data: { mappings: { ...(conn.mappings as Record<string, unknown>), feeRecording: 'automatic' } as Prisma.InputJsonValue } });
      const before = await prisma.journalEntry.count({ where: { organizationId: s.orgId } });
      const again = await importSettlement(s.orgId, s.userId, s.connectionId, payload);
      expect(again).toMatchObject({ feeRecording: 'automatic', feesToJournal: '0.00', posted: 0, alreadySettled: 1, failed: [] });
      expect(await prisma.journalEntry.count({ where: { organizationId: s.orgId } })).toBe(before);
      expect(await accountBalance(s.orgId, accounts.platformFee)).toBe(0);
      await assertTrialBalanced(s.orgId, 'manual then automatic re-import');
    } finally { await cleanupOrg(s.orgId); }
  });

  it('totals the fees to journal across a statement with mixed orders', async () => {
    const s = await seedImportedOrder();
    try {
      const accounts = await useManualFees(s);
      const item = await prisma.item.findFirstOrThrow({ where: { organizationId: s.orgId }, select: { id: true } });
      const second = await importMarketplaceOrders(s.orgId, s.userId, s.connectionId, [{
        orderNo: 'ORD2', issueDate: '2026-06-02', lines: [{ itemId: item.id, description: 'Stocked Product', sku: 'SKU-STK', quantity: 2, unitPrice: 100_000 }],
      }], { recordPayment: true });
      expect(second.created).toBe(1);
      const gross2 = Number((await prisma.salesInvoice.findFirstOrThrow({ where: { organizationId: s.orgId, poNumber: 'ORD2' } })).totalAmount);
      const walletBefore = await accountBalance(s.orgId, s.walletAccountId);
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [
        // Fees only: nothing is posted for this order.
        { orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross - 30_000, charges: { commissionFee: 25_000, transactionFee: 5_000 }, requireMappedCharges: true },
        // No platform fees: PPh 22 and the discount post as usual.
        { orderId: 'ORD2', settlementDate: '2026-07-02', netReleased: gross2 - 3_000, charges: { customTax: 1_000, sellerPromotion: 2_000 }, requireMappedCharges: true },
      ] });
      expect(result).toMatchObject({ feeRecording: 'manual', feesToJournal: '30000.00', posted: 2, failed: [] });
      const first = await settlementLines(s, 'ORD1');
      expect(first.receipt.settledAt).toBeTruthy();
      expect(first.entry).toBeNull();
      const other = await settlementLines(s, 'ORD2');
      expect(other.lines.find(line => line.accountId === accounts.pph22)?.debit.toFixed(2)).toBe('1000.00');
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(walletBefore - 3_000, 2);
      await assertTrialBalanced(s.orgId, 'manual fees, mixed orders');
    } finally { await cleanupOrg(s.orgId); }
  });

  it('imports with no platform or affiliate fee accounts mapped', async () => {
    const s = await seedImportedOrder();
    try {
      await useManualFees(s, { dropFeeAccounts: true });
      const result = await importSettlement(s.orgId, s.userId, s.connectionId, { orders: [{
        orderId: 'ORD1', settlementDate: '2026-07-01', netReleased: s.gross - 52_500,
        charges: { commissionFee: 40_000, serviceFee: 10_000, customTax: 2_500 }, requireMappedCharges: true,
      }] });
      expect(result).toMatchObject({ posted: 1, feesToJournal: '50000.00', failed: [] });
      expect(await accountBalance(s.orgId, s.walletAccountId)).toBeCloseTo(s.gross - 2_500, 2);
      await assertTrialBalanced(s.orgId, 'manual fees without fee accounts');
    } finally { await cleanupOrg(s.orgId); }
  });
});
