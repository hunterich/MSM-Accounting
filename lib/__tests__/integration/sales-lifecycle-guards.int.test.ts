/**
 * Sales-module lifecycle guards, driven through the API routes against a real
 * Postgres DB:
 *   1. an invoice edit writes only whitelisted header columns — no nested
 *      relation writes (createdBy / customer / organization) reach Prisma;
 *   2. an edit cannot move a DRAFT invoice to OVERDUE/PAID without posting;
 *   3. an invoice with a sales return cannot be voided (stock would be
 *      restored twice);
 *   4. sales orders follow DRAFT → CONFIRMED → INVOICED, and voiding or
 *      deleting the invoice hands the order back for re-invoicing.
 *
 * Run with:  npm run test:int
 */
import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { InventoryDocumentType } from '@prisma/client';
import { addCostLayer } from '../../inventory-costing';
import { voidInvoice } from '../../invoice-void';
import {
  prisma, createTestOrg, createCustomer, createItem, disconnect,
  inventoryLotValue, journalEntryCount, assertTrialBalanced, assertInventoryReconciled,
} from './harness';
import { POST as createInvoice } from '../../../src/app/api/v1/invoices/route';
import { PUT as editInvoice, DELETE as deleteInvoice } from '../../../src/app/api/v1/invoices/[id]/route';
import { POST as voidInvoiceRoute } from '../../../src/app/api/v1/invoices/[id]/void/route';
import { POST as createSalesReturn } from '../../../src/app/api/v1/sales-returns/route';
import { POST as createSalesOrder } from '../../../src/app/api/v1/sales-orders/route';
import { PUT as editSalesOrder } from '../../../src/app/api/v1/sales-orders/[id]/route';
import { POST as convertSalesOrder } from '../../../src/app/api/v1/sales-orders/[id]/convert/route';

afterAll(disconnect);

const DAY = '2026-09-10';

async function setup() {
  const org = await createTestOrg();
  const customerId = await createCustomer(org.orgId);
  const role = await prisma.role.create({ data: { organizationId: org.orgId, name: 'Admin', roleType: 'ADMIN' } });
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@sales-guards.test`, fullName: 'Sales QA' } });
  await prisma.userOrganization.create({ data: { organizationId: org.orgId, userId: user.id, roleId: role.id } });
  const request = (body?: unknown, method = 'POST') => new NextRequest('http://localhost/api/v1/sales', {
    method,
    headers: { 'x-org-id': org.orgId, 'x-user-id': user.id, 'x-role-type': 'ADMIN', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  const json = async (res: Response) => {
    const payload = await res.json();
    return payload?.data ?? payload;
  };
  return { org, customerId, user, request, ctx, json };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function draftInvoice(s: Setup, lines: unknown[] = [{ description: 'Service', quantity: 1, price: 1000 }]) {
  const res = await createInvoice(s.request({ customerId: s.customerId, issueDate: DAY, tax: { enabled: false }, lines }));
  expect(res.status).toBe(201);
  return (await s.json(res)).id as string;
}

describe('invoice edit writes only whitelisted header fields', () => {
  it('ignores nested relation writes in the body', async () => {
    const s = await setup();
    const victim = await prisma.user.create({ data: { email: `${randomUUID()}@victim.test`, fullName: 'Victim', passwordHash: 'original-hash' } });
    const outsider = await prisma.user.create({ data: { email: `${randomUUID()}@outsider.test`, fullName: 'Outsider' } });
    const id = await draftInvoice(s);
    await prisma.salesInvoice.update({ where: { id }, data: { createdById: victim.id } });
    const orgBefore = await prisma.organization.findUniqueOrThrow({ where: { id: s.org.orgId } });

    const res = await editInvoice(s.request({
      notes: 'edited',
      createdBy: { update: { email: 'attacker@evil.test', passwordHash: 'attacker-hash' } },
      customer: { update: { creditLimit: 999_999_999 } },
      organization: { update: { legalName: 'pwned' } },
      deletedAt: new Date().toISOString(),
      postingTracked: true,
    }, 'PUT'), s.ctx(id));
    expect(res.status).toBe(200);

    const after = await prisma.salesInvoice.findUniqueOrThrow({ where: { id } });
    expect(after.notes).toBe('edited');
    expect(after.deletedAt).toBeNull();
    expect(after.postingTracked).toBe(false);
    expect(after.createdById).toBe(victim.id);
    const victimAfter = await prisma.user.findUniqueOrThrow({ where: { id: victim.id } });
    expect(victimAfter.email).toBe(victim.email);
    expect(victimAfter.passwordHash).toBe('original-hash');
    expect((await prisma.customer.findUniqueOrThrow({ where: { id: s.customerId } })).creditLimit.toNumber()).toBe(0);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: s.org.orgId } })).legalName).toBe(orgBefore.legalName);

    // Re-pointing the creator at another user is ignored too.
    const connect = await editInvoice(s.request({ notes: 'again', createdBy: { connect: { id: outsider.id } } }, 'PUT'), s.ctx(id));
    expect(connect.status).toBe(200);
    expect((await prisma.salesInvoice.findUniqueOrThrow({ where: { id } })).createdById).toBe(victim.id);
  });

  it('still saves the header fields the invoice form sends', async () => {
    const s = await setup();
    const id = await draftInvoice(s);
    const res = await editInvoice(s.request({
      customerId: s.customerId,
      invoiceType: 'Sales Invoice',
      salesTypeId: null,
      issueDate: new Date('2026-09-12').toISOString(),
      dueDate: '2026-10-12',
      shippingDate: null,
      poNumber: 'PO-77',
      billingAddress: null,
      shippingAddress: 'Jl. Contoh 1',
      notes: 'form save',
    }, 'PUT'), s.ctx(id));
    expect(res.status).toBe(200);
    const after = await prisma.salesInvoice.findUniqueOrThrow({ where: { id } });
    expect(after.issueDate.toISOString()).toBe('2026-09-12T00:00:00.000Z');
    expect(after.dueDate?.toISOString()).toBe('2026-10-12T00:00:00.000Z');
    expect(after.poNumber).toBe('PO-77');
    expect(after.shippingAddress).toBe('Jl. Contoh 1');
    expect(after.notes).toBe('form save');
  });
});

describe('invoice edit cannot change status outside the send', () => {
  it.each(['OVERDUE', 'PAID', 'PENDING_APPROVAL'])('refuses DRAFT → %s alongside other fields, posting nothing', async (status) => {
    const s = await setup();
    const id = await draftInvoice(s);
    const res = await editInvoice(s.request({ status, notes: 'sneak' }, 'PUT'), s.ctx(id));
    expect(res.status).toBe(422);
    const after = await prisma.salesInvoice.findUniqueOrThrow({ where: { id } });
    expect(after.status).toBe('DRAFT');
    expect(after.notes).toBeNull();
    expect(await journalEntryCount(s.org.orgId)).toBe(0);
  });

  it('still sends a DRAFT with other edits in the same request', async () => {
    const s = await setup();
    const id = await draftInvoice(s);
    const res = await editInvoice(s.request({ status: 'SENT', notes: 'send it' }, 'PUT'), s.ctx(id));
    expect(res.status).toBe(200);
    const after = await prisma.salesInvoice.findUniqueOrThrow({ where: { id } });
    expect(after.status).toBe('SENT');
    expect(after.notes).toBe('send it');
    expect(await journalEntryCount(s.org.orgId)).toBeGreaterThan(0);
    await assertTrialBalanced(s.org.orgId, 'after send');
  });
});

describe('invoice void with a sales return', () => {
  it('is refused, leaving stock and the ledger as they were', async () => {
    const s = await setup();
    const itemId = await createItem(s.org.orgId, 100);
    await prisma.$transaction((tx) => addCostLayer(tx, s.org.orgId, itemId, null, 10, 100,
      InventoryDocumentType.PURCHASE, 'opening', new Date(DAY), undefined, s.org.accounts.inventoryAsset));
    const id = await draftInvoice(s, [{ itemId, description: 'Widget', quantity: 4, price: 250 }]);
    expect((await editInvoice(s.request({ status: 'SENT' }, 'PUT'), s.ctx(id))).status).toBe(200);
    const line = await prisma.salesInvoiceLine.findFirstOrThrow({ where: { invoiceId: id } });
    const ret = await createSalesReturn(s.request({
      customerId: s.customerId, invoiceId: id, returnDate: DAY, status: 'APPROVED',
      lines: [{ sourceInvoiceLineId: line.id, itemId, goodsReceived: true, qtyReturn: 2, price: 250 }],
    }));
    expect(ret.status).toBe(201);
    expect(await inventoryLotValue(s.org.orgId)).toBeCloseTo(800, 2); // 1000 − 400 sold + 200 returned
    const journals = await journalEntryCount(s.org.orgId);

    const res = await voidInvoiceRoute(s.request(), s.ctx(id));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/sales returns/i);
    expect((await prisma.salesInvoice.findUniqueOrThrow({ where: { id } })).status).toBe('SENT');
    expect(await inventoryLotValue(s.org.orgId)).toBeCloseTo(800, 2);
    expect(await journalEntryCount(s.org.orgId)).toBe(journals);
    await assertTrialBalanced(s.org.orgId, 'after refused void');
    await assertInventoryReconciled(s.org.orgId, 'after refused void');
  });

  it('a draft return also blocks the void', async () => {
    const s = await setup();
    const id = await draftInvoice(s);
    expect((await editInvoice(s.request({ status: 'SENT' }, 'PUT'), s.ctx(id))).status).toBe(200);
    const line = await prisma.salesInvoiceLine.findFirstOrThrow({ where: { invoiceId: id } });
    const ret = await createSalesReturn(s.request({
      customerId: s.customerId, invoiceId: id, returnDate: DAY,
      lines: [{ sourceInvoiceLineId: line.id, qtyReturn: 1, price: 1000 }],
    }));
    expect(ret.status).toBe(201);
    await expect(prisma.$transaction((tx) => voidInvoice(tx, s.org.orgId, id, { date: new Date(DAY) })))
      .rejects.toThrow(/sales returns/i);
  });
});

describe('sales order lifecycle', () => {
  async function salesOrder(s: Setup, status = 'DRAFT') {
    const res = await createSalesOrder(s.request({
      customerId: s.customerId, customerName: 'Test Customer', status,
      items: [{ description: 'Service', quantity: 1, price: 100 }],
    }));
    return res;
  }

  it('cannot be created as INVOICED or pending approval', async () => {
    const s = await setup();
    for (const status of ['INVOICED', 'PENDING_APPROVAL']) {
      expect((await salesOrder(s, status)).status).toBe(400);
    }
    expect(await prisma.salesOrder.count({ where: { organizationId: s.org.orgId } })).toBe(0);
  });

  it('converts only once confirmed', async () => {
    const s = await setup();
    const soId = (await s.json(await salesOrder(s))).id as string;
    const early = await convertSalesOrder(s.request(), s.ctx(soId));
    expect(early.status).toBe(422);
    expect(await prisma.salesInvoice.count({ where: { organizationId: s.org.orgId } })).toBe(0);

    await prisma.salesOrder.update({ where: { id: soId }, data: { status: 'PENDING_APPROVAL' } });
    expect((await convertSalesOrder(s.request(), s.ctx(soId))).status).toBe(422);

    await prisma.salesOrder.update({ where: { id: soId }, data: { status: 'CONFIRMED' } });
    expect((await convertSalesOrder(s.request(), s.ctx(soId))).status).toBe(201);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: soId } })).status).toBe('INVOICED');
  });

  it('refuses edits that skip approval or rewrite an invoiced order', async () => {
    const s = await setup();
    const soId = (await s.json(await salesOrder(s))).id as string;

    await prisma.salesOrder.update({ where: { id: soId }, data: { status: 'PENDING_APPROVAL' } });
    const bypass = await editSalesOrder(s.request({ status: 'CONFIRMED' }, 'PUT'), s.ctx(soId));
    expect(bypass.status).toBe(422);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: soId } })).status).toBe('PENDING_APPROVAL');

    for (const status of ['INVOICED', 'PENDING_APPROVAL']) {
      await prisma.salesOrder.update({ where: { id: soId }, data: { status: 'DRAFT' } });
      expect((await editSalesOrder(s.request({ status }, 'PUT'), s.ctx(soId))).status).toBe(400);
    }

    await prisma.salesOrder.update({ where: { id: soId }, data: { status: 'CONFIRMED' } });
    const converted = await s.json(await convertSalesOrder(s.request(), s.ctx(soId)));
    const rewrite = await editSalesOrder(s.request({ status: 'DRAFT', items: [{ description: 'Changed', quantity: 50, price: 100 }] }, 'PUT'), s.ctx(soId));
    expect(rewrite.status).toBe(422);
    const after = await prisma.salesOrder.findUniqueOrThrow({ where: { id: soId }, include: { items: true } });
    expect(after.status).toBe('INVOICED');
    expect(after.invoiceId).toBe(converted.invoice.id);
    expect(after.items.map((item) => item.description)).toEqual(['Service']);
  });

  it('a cancelled order can only be reopened as a draft', async () => {
    const s = await setup();
    const soId = (await s.json(await salesOrder(s))).id as string;
    expect((await editSalesOrder(s.request({ status: 'CANCELLED' }, 'PUT'), s.ctx(soId))).status).toBe(200);
    expect((await editSalesOrder(s.request({ status: 'CONFIRMED' }, 'PUT'), s.ctx(soId))).status).toBe(422);
    expect((await editSalesOrder(s.request({ status: 'DRAFT' }, 'PUT'), s.ctx(soId))).status).toBe(200);
  });

  it('is handed back when its draft invoice is deleted', async () => {
    const s = await setup();
    const soId = (await s.json(await salesOrder(s, 'CONFIRMED'))).id as string;
    const first = await s.json(await convertSalesOrder(s.request(), s.ctx(soId)));
    expect((await deleteInvoice(s.request(undefined, 'DELETE'), s.ctx(first.invoice.id))).status).toBe(200);

    const released = await prisma.salesOrder.findUniqueOrThrow({ where: { id: soId } });
    expect(released.status).toBe('CONFIRMED');
    expect(released.invoiceId).toBeNull();
    const again = await convertSalesOrder(s.request(), s.ctx(soId));
    expect(again.status).toBe(201);
    expect((await s.json(again)).invoice.id).not.toBe(first.invoice.id);
  });

  it('is handed back when its posted invoice is voided', async () => {
    const s = await setup();
    const soId = (await s.json(await salesOrder(s, 'CONFIRMED'))).id as string;
    const { invoice } = await s.json(await convertSalesOrder(s.request(), s.ctx(soId)));
    expect((await editInvoice(s.request({ status: 'SENT' }, 'PUT'), s.ctx(invoice.id))).status).toBe(200);
    expect((await voidInvoiceRoute(s.request(), s.ctx(invoice.id))).status).toBe(200);

    const released = await prisma.salesOrder.findUniqueOrThrow({ where: { id: soId } });
    expect(released.status).toBe('CONFIRMED');
    expect(released.invoiceId).toBeNull();
    await assertTrialBalanced(s.org.orgId, 'after void');
  });
});
