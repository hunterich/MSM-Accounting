/**
 * #220 part 2: the purchase returns clearing account reconciles with debit notes.
 *
 * A return is booked at the agreed supplier value (net of tax). Stock leaves at
 * its carrying cost; the difference goes to the purchase return variance
 * account. Non-stock lines reverse the account their bill line was charged to.
 * The debit note then credits clearing with the same net value, so clearing is
 * zero once the supplier credits the agreed amount and otherwise shows exactly
 * the credit still owed.
 *
 * Driven through the real routes, including the form's "Save & Create Debit
 * Note" status (PENDING_DEBIT_NOTE), which used to save without posting.
 */
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postBillToLedger } from '../../bill-posting';
import { voidPurchaseReturn } from '../../return-void';
import { postPurchaseReturnOnApproval } from '../../purchase-return-posting';
import { POST as previewReturn } from '@/src/app/api/v1/purchase-returns/preview/route';
import { POST as createReturn } from '@/src/app/api/v1/purchase-returns/route';
import { POST as createDebit } from '@/src/app/api/v1/debit-notes/route';
import { PUT as applyDebit } from '@/src/app/api/v1/debit-notes/[id]/route';
import {
  accountBalance, assertTrialBalanced, cleanupOrg, createItem, createTestOrg, createVendor, disconnect,
  inventoryLedgerValue, prisma, type TestOrg,
} from './harness';

const date = '2026-09-01';
const context = (id: string) => ({ params: Promise.resolve({ id }) });

let org: TestOrg;
let userId: string;
let vendorId: string;
let itemId: string;
let freightId: string;
let billA: Awaited<ReturnType<typeof makeBill>>;
let billB: Awaited<ReturnType<typeof makeBill>>;
let billService: Awaited<ReturnType<typeof makeBill>>;

const request = (method: 'POST' | 'PUT', body: unknown) => new NextRequest('http://localhost/api/v1/test', {
  method,
  headers: { 'x-org-id': org.orgId, 'x-user-id': userId, 'x-role-type': 'ADMIN', 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function makeBill(number: string, line: { itemId?: string; accountId?: string; quantity: number; price: number; taxable: boolean }) {
  const net = line.quantity * line.price;
  const tax = line.taxable ? net * 0.11 : 0;
  const bill = await prisma.bill.create({ data: {
    organizationId: org.orgId, vendorId, number, issueDate: new Date(date), status: 'OPEN',
    taxable: line.taxable, taxInclusive: false, taxRate: 11, subtotal: net, taxAmount: tax, totalAmount: net + tax,
    lines: { create: [{ lineNo: 1, itemId: line.itemId, accountId: line.accountId, description: number, quantity: line.quantity,
      price: line.price, lineTotal: net, taxable: line.taxable }] },
  }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
  await prisma.$transaction(tx => postBillToLedger(tx, org.orgId, bill));
  return bill;
}

/** Save a return the way the form does: preview, then "Save & Create Debit Note". */
async function saveReturn(bill: typeof billA, qtyReturn: string, price: string) {
  const input = {
    billId: bill.id, vendorId, applyTax: bill.taxable, taxIncluded: false, taxRate: '11.00', returnDate: date,
    lines: [{ lineKey: bill.lines[0].id, itemId: bill.lines[0].itemId ?? undefined, qtyReturn, price }],
  };
  const preview = await previewReturn(request('POST', input));
  expect(preview.status, await preview.clone().text()).toBe(200);
  const value = await preview.json();
  const saved = await createReturn(request('POST', {
    ...input, status: 'PENDING_DEBIT_NOTE',
    expectedValuation: { totalAmount: value.totalAmount, taxAmount: value.taxAmount },
  }));
  expect(saved.status, await saved.clone().text()).toBe(201);
  return prisma.purchaseReturn.findUniqueOrThrow({
    where: { id: (await saved.json()).id },
    include: { journalEntry: { include: { lines: true } } },
  });
}

async function applyNote(ret: { id: string; billId: string }, amount: number, taxAmount: number) {
  const created = await createDebit(request('POST', {
    vendorId, sourceBillId: ret.billId, purchaseReturnId: ret.id, date, amount, taxAmount, applyTax: taxAmount > 0,
  }));
  expect(created.status, await created.clone().text()).toBe(201);
  const applied = await applyDebit(request('PUT', { status: 'APPLIED' }), context((await created.json()).id));
  expect(applied.status, await applied.clone().text()).toBe(200);
}

const journal = (entry: { lines: Array<{ accountId: string; debit: unknown; credit: unknown }> } | null) =>
  Object.fromEntries((entry?.lines ?? []).map(l => [l.accountId, [Number(l.debit), Number(l.credit)]]));
const balance = (accountId: string) => accountBalance(org.orgId, accountId);

beforeAll(async () => {
  org = await createTestOrg({ costingMethod: 'WEIGHTED_AVERAGE' });
  userId = (await prisma.user.create({ data: { email: `pr-clearing-${randomUUID()}@test.local`, fullName: 'Clearing QA' } })).id;
  vendorId = await createVendor(org.orgId);
  itemId = await createItem(org.orgId);
  freightId = (await prisma.account.create({ data: {
    organizationId: org.orgId, code: '5300', name: 'Freight In', type: 'EXPENSE', normalSide: 'DEBIT',
  } })).id;
  // 10 @ 1,000 then 10 @ 2,000: weighted-average carrying cost 1,500.
  billA = await makeBill('BILL-A', { itemId, quantity: 10, price: 1000, taxable: true });
  billB = await makeBill('BILL-B', { itemId, quantity: 10, price: 2000, taxable: true });
  billService = await makeBill('BILL-FREIGHT', { accountId: freightId, quantity: 1, price: 5000, taxable: false });
});

afterAll(async () => {
  if (org) await cleanupOrg(org.orgId);
  if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  await disconnect();
});

describe('purchase returns clearing reconciles with debit notes (#220)', () => {
  it('a return saved from the form posts at the agreed value, with stock at cost and the difference as variance', async () => {
    const ret = await saveReturn(billA, '2', '1000');
    expect(ret.status).toBe('PENDING_DEBIT_NOTE');
    expect(ret.journalEntryId, 'the form status must post the return').not.toBeNull();
    expect(journal(ret.journalEntry)).toEqual({
      [org.accounts.apReturn]: [2000, 0],              // agreed 2 × 1,000, net of PPN
      [org.accounts.inventoryAsset]: [0, 3000],         // carrying cost 2 × 1,500
      [org.accounts.apReturnVariance]: [1000, 0],       // supplier credits less than cost
    });
    expect(await inventoryLedgerValue(org.orgId)).toBe(27000);

    // The debit note credits clearing with the same net and reverses the PPN.
    const taxBefore = await balance(org.accounts.apTax);
    await applyNote(ret, 2220, 220);
    expect(await balance(org.accounts.apReturn)).toBe(0);
    expect(await balance(org.accounts.apTax)).toBe(taxBefore - 220);
    expect(await balance(org.accounts.apReturnVariance)).toBe(1000);
    await assertTrialBalanced(org.orgId, 'return below cost');
  });

  it('a supplier credit above stock cost is a variance gain; a partial credit leaves the exact open claim', async () => {
    const ret = await saveReturn(billB, '2', '2000');
    expect(journal(ret.journalEntry)).toEqual({
      [org.accounts.apReturn]: [4000, 0],
      [org.accounts.inventoryAsset]: [0, 3000],
      [org.accounts.apReturnVariance]: [0, 1000],
    });
    expect(await balance(org.accounts.apReturnVariance)).toBe(0); // +1,000 earlier, −1,000 now

    await applyNote(ret, 2220, 220);                              // supplier credits half so far
    expect(await balance(org.accounts.apReturn)).toBe(2000);      // still owed: 4,000 − 2,000
    await applyNote(ret, 2220, 220);
    expect(await balance(org.accounts.apReturn)).toBe(0);
    await assertTrialBalanced(org.orgId, 'return above cost');
  });

  it('a non-stock line reverses the account its bill line was charged to', async () => {
    const ret = await saveReturn(billService, '1', '5000');
    expect(journal(ret.journalEntry)).toEqual({
      [org.accounts.apReturn]: [5000, 0],
      [freightId]: [0, 5000],
    });
    await applyNote(ret, 5000, 0);
    expect(await balance(org.accounts.apReturn)).toBe(0);
    expect(await balance(freightId)).toBe(0);
    await assertTrialBalanced(org.orgId, 'non-stock return');
  });

  it('voiding a return before its debit note reverses clearing, stock and variance together', async () => {
    const before = await Promise.all([
      balance(org.accounts.apReturn), balance(org.accounts.inventoryAsset), balance(org.accounts.apReturnVariance),
      inventoryLedgerValue(org.orgId),
    ]);
    const ret = await saveReturn(billA, '1', '1000');
    expect(journal(ret.journalEntry)).toEqual({
      [org.accounts.apReturn]: [1000, 0],
      [org.accounts.inventoryAsset]: [0, 1500],
      [org.accounts.apReturnVariance]: [500, 0],
    });
    await prisma.$transaction(tx => voidPurchaseReturn(tx, org.orgId, ret.id, { date: new Date(date) }));
    expect(await Promise.all([
      balance(org.accounts.apReturn), balance(org.accounts.inventoryAsset), balance(org.accounts.apReturnVariance),
      inventoryLedgerValue(org.orgId),
    ])).toEqual(before);
    await assertTrialBalanced(org.orgId, 'voided return');
  });

  it('refuses to return a fixed-asset purchase line, even at a zero price', async () => {
    const assetAccount = await prisma.account.create({ data: {
      organizationId: org.orgId, code: '1700', name: 'Equipment', type: 'ASSET', normalSide: 'DEBIT',
    } });
    const category = await prisma.assetCategory.create({ data: { organizationId: org.orgId, name: 'Equipment' } });
    const asset = await prisma.asset.create({ data: {
      organizationId: org.orgId, assetNo: 'FA-RET', name: 'Forklift', categoryId: category.id,
      acquisitionDate: new Date(date), acquisitionCost: 5000, bookValue: 5000,
    } });
    const bill = await prisma.bill.create({ data: {
      organizationId: org.orgId, vendorId, number: 'BILL-ASSET', issueDate: new Date(date), status: 'OPEN',
      taxable: false, subtotal: 5000, totalAmount: 5000,
      lines: { create: [{ lineNo: 1, description: 'Forklift', quantity: 1, price: 5000, lineTotal: 5000,
        accountId: assetAccount.id, assetId: asset.id, taxable: false }] },
    }, include: { lines: true } });
    const journals = await prisma.journalEntry.count({ where: { organizationId: org.orgId } });
    for (const price of ['5000', '0']) {
      const res = await createReturn(request('POST', {
        billId: bill.id, vendorId, applyTax: false, taxIncluded: false, taxRate: '11.00', returnDate: date,
        status: 'PENDING_DEBIT_NOTE', lines: [{ lineKey: bill.lines[0].id, qtyReturn: '1', price }],
      }));
      expect(res.status, `price ${price}`).toBe(422);
      expect(await res.text()).toMatch(/fixed asset/i);
    }
    expect(await prisma.journalEntry.count({ where: { organizationId: org.orgId } })).toBe(journals);
    expect(await prisma.purchaseReturn.count({ where: { organizationId: org.orgId, billId: bill.id } })).toBe(0);
  });

  it('refuses a debit note while its return awaits approval, since the return has not posted', async () => {
    const ret = await prisma.purchaseReturn.create({ data: {
      organizationId: org.orgId, vendorId, billId: billA.id, number: 'PR-AWAITING', returnDate: new Date(date),
      status: 'PENDING_APPROVAL', subtotal: 1000, taxAmount: 110, totalAmount: 1110,
      lines: { create: [{ lineNo: 1, lineKey: billA.lines[0].id, itemId, description: 'BILL-A', qtyReturn: 1, price: 1000, lineTotal: 1000, taxAmount: 110 }] },
    } });
    const created = await createDebit(request('POST', {
      vendorId, sourceBillId: billA.id, purchaseReturnId: ret.id, date, amount: 1110, taxAmount: 110, applyTax: true,
    }));
    expect(created.status, await created.clone().text()).toBe(201); // a draft note may be prepared
    const clearing = await balance(org.accounts.apReturn);
    const applied = await applyDebit(request('PUT', { status: 'APPLIED' }), context((await created.json()).id));
    expect(applied.status).toBe(422);
    expect(await applied.text()).toMatch(/until the linked purchase return is approved/);
    expect(await balance(org.accounts.apReturn)).toBe(clearing);
  });

  it('refuses a returns account from another company or a header account', async () => {
    const other = await createTestOrg();
    try {
      const header = await prisma.account.create({ data: {
        organizationId: org.orgId, code: '1599', name: 'Clearing header', type: 'ASSET', normalSide: 'DEBIT', isPostable: false,
      } });
      for (const returnAccountId of [other.accounts.apReturn, header.id]) {
        const ret = await prisma.purchaseReturn.create({ data: {
          organizationId: org.orgId, vendorId, billId: billA.id, number: `PR-ACCT-${returnAccountId.slice(-6)}`, returnDate: new Date(date),
          status: 'APPROVED', returnAccountId, subtotal: 1000, totalAmount: 1000,
          lines: { create: [{ lineNo: 1, lineKey: billA.lines[0].id, itemId, description: 'BILL-A', qtyReturn: 1, price: 1000, lineTotal: 1000, taxAmount: 0 }] },
        } });
        const stock = await inventoryLedgerValue(org.orgId);
        await expect(prisma.$transaction(tx => postPurchaseReturnOnApproval(tx, ret.id))).rejects.toThrow(/active, postable account in this company/);
        expect(await inventoryLedgerValue(org.orgId)).toBe(stock);
      }
    } finally { await cleanupOrg(other.orgId); }
  });

  it('refuses to post a cost difference when no variance account is configured, writing nothing', async () => {
    const settings = (await prisma.organization.findUniqueOrThrow({ where: { id: org.orgId } })).accountDefaults as Record<string, string>;
    const { apReturnVariance: _omit, ...withoutVariance } = settings;
    await prisma.organization.update({ where: { id: org.orgId }, data: { accountDefaults: withoutVariance } });
    await prisma.account.update({ where: { id: org.accounts.apReturnVariance }, data: { name: 'Unrelated expense' } });
    await prisma.account.update({ where: { id: org.accounts.inventoryAdjustment }, data: { name: 'Stock count write-off' } });
    try {
      const journals = await prisma.journalEntry.count({ where: { organizationId: org.orgId } });
      const stock = await inventoryLedgerValue(org.orgId);
      const input = {
        billId: billA.id, vendorId, applyTax: true, taxIncluded: false, taxRate: '11.00', returnDate: date,
        status: 'PENDING_DEBIT_NOTE', lines: [{ lineKey: billA.lines[0].id, itemId, qtyReturn: '1', price: '1000' }],
      };
      const res = await createReturn(request('POST', input));
      expect(res.status).toBe(422);
      expect(await res.text()).toMatch(/variance account/i);
      expect(await prisma.journalEntry.count({ where: { organizationId: org.orgId } })).toBe(journals);
      expect(await inventoryLedgerValue(org.orgId)).toBe(stock);
    } finally {
      await prisma.account.update({ where: { id: org.accounts.apReturnVariance }, data: { name: 'Purchase Return Variance' } });
      await prisma.account.update({ where: { id: org.accounts.inventoryAdjustment }, data: { name: 'Inventory Variance' } });
      await prisma.organization.update({ where: { id: org.orgId }, data: { accountDefaults: settings } });
    }
  });
});
