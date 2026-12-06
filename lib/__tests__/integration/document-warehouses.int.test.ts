import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, describe, expect, it } from 'vitest';
import { accountingDay } from '@/lib/accounting-date';
import { applyBillPoReceipt } from '@/lib/bill-po-receipt';
import { POST as createInvoice } from '@/src/app/api/v1/invoices/route';
import { PUT as updateInvoice } from '@/src/app/api/v1/invoices/[id]/route';
import { POST as receivePo } from '@/src/app/api/v1/purchase-orders/[id]/receive/route';
import {
  accountBalance, assertTrialBalanced, cleanupOrg, createCustomer, createItem, createTestOrg,
  createVendor, disconnect, prisma,
} from './harness';

afterAll(disconnect);

describe('warehouse selection for invoices and goods receipts', () => {
  it.each(['FIFO', 'WEIGHTED_AVERAGE'] as const)('keeps stock and book value in the selected %s warehouse', async costingMethod => {
    const org = await createTestOrg({ costingMethod });
    const otherOrg = await createTestOrg();
    const user = await prisma.user.create({
      data: { email: `warehouse-${randomUUID()}@test.local`, fullName: 'Warehouse Tester', passwordHash: 'x', status: 'ACTIVE' },
    });
    try {
      const role = await prisma.role.create({ data: { name: 'Admin', organizationId: org.orgId, roleType: 'ADMIN' } });
      await prisma.userOrganization.create({
        data: { userId: user.id, organizationId: org.orgId, roleId: role.id, isActive: true },
      });
      await prisma.organization.update({ where: { id: org.orgId }, data: { features: { multiWarehouse: true } } });
      const vendorId = await createVendor(org.orgId);
      const customerId = await createCustomer(org.orgId);
      const itemId = await createItem(org.orgId);
      const main = org.warehouseId;
      const annex = (await prisma.warehouse.create({
        data: { organizationId: org.orgId, code: 'ANNEX', name: 'Annex' },
      })).id;
      const today = accountingDay(new Date());
      const request = (path: string, method: string, body: unknown) => new NextRequest(`http://localhost/api/v1/${path}`, {
        method,
        headers: { 'x-org-id': org.orgId, 'x-user-id': user.id, 'x-role-type': 'ADMIN', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const createPo = (number: string, quantity: number, price: number) => prisma.purchaseOrder.create({
        data: {
          organizationId: org.orgId, vendorId, number, date: new Date(today), status: 'APPROVED',
          totalAmount: quantity * price,
          lines: { create: { lineNo: 1, itemId, description: 'Stock', quantity, price, lineTotal: quantity * price } },
        },
        include: { lines: true },
      });
      const receive = (po: Awaited<ReturnType<typeof createPo>>, qtyReceived: number, warehouseId?: string) =>
        receivePo(request(`purchase-orders/${po.id}/receive`, 'POST', {
          warehouseId, lines: [{ purchaseOrderLineId: po.lines[0].id, qtyReceived }],
        }), { params: Promise.resolve({ id: po.id }) });
      const quantities = async () => {
        const rows = await prisma.inventoryLedgerEntry.groupBy({
          by: ['warehouseId'], where: { organizationId: org.orgId, itemId }, _sum: { qtyIn: true, qtyOut: true },
        });
        return Object.fromEntries(rows.map(row => [
          row.warehouseId ?? 'unassigned',
          Number(row._sum.qtyIn) - Number(row._sum.qtyOut),
        ]));
      };

      const mainPo = await createPo('PO-MAIN', 10, 1000);
      const annexPo = await createPo('PO-ANNEX', 5, 2000);
      expect((await receive(mainPo, 10, main)).status).toBe(201);
      expect((await receive(annexPo, 2)).status).toBe(422);
      expect((await receive(annexPo, 2, otherOrg.warehouseId)).status).toBe(422);
      const firstReceipt = await receive(annexPo, 2, annex);
      expect(firstReceipt.status).toBe(201);
      const { billId } = await firstReceipt.json();
      expect(await prisma.bill.findUnique({ where: { id: billId } })).toMatchObject({ receiptWarehouseId: annex });
      expect((await receive(annexPo, 1, main)).status).toBe(422);
      expect((await receive(annexPo, 1)).status).toBe(201);

      // An implicit receipt of the remaining PO lines must use the same pool.
      const directBill = await prisma.bill.create({
        data: {
          organizationId: org.orgId, vendorId, number: 'DIRECT', poId: annexPo.id, issueDate: new Date(today),
          lines: { create: {
            lineNo: 1, itemId, description: 'Stock', quantity: 2, price: 2000, lineTotal: 4000,
            purchaseOrderLineId: annexPo.lines[0].id,
          } },
        },
        include: { lines: true, charges: true },
      });
      await prisma.$transaction(tx => applyBillPoReceipt(tx, org.orgId, directBill));
      expect(await prisma.bill.findUnique({ where: { id: directBill.id } })).toMatchObject({ receiptWarehouseId: annex });
      expect(await quantities()).toEqual({ [main]: 10, [annex]: 5 });

      const invoiceBody = {
        number: 'SALE-ANNEX', customerId, issueDate: today, tax: { enabled: false },
        lines: [{ itemId, description: 'Stock', quantity: 6, price: 3000 }],
      };
      expect((await createInvoice(request('invoices', 'POST', { ...invoiceBody, warehouseId: otherOrg.warehouseId }), {})).status).toBe(422);
      const created = await createInvoice(request('invoices', 'POST', { ...invoiceBody, warehouseId: annex }), {});
      expect(created.status).toBe(201);
      const { id } = await created.json();
      const update = (body: unknown) => updateInvoice(request(`invoices/${id}`, 'PUT', body), { params: Promise.resolve({ id }) });
      expect((await update({ warehouseId: otherOrg.warehouseId })).status).toBe(422);
      const shortage = await update({ status: 'SENT' });
      expect(shortage.status).toBe(422);
      expect((await shortage.json()).error).toContain('in the selected warehouse: requested 6, available 5');
      expect(await quantities()).toEqual({ [main]: 10, [annex]: 5 });
      expect(await prisma.salesInvoice.findUnique({ where: { id } })).toMatchObject({ status: 'DRAFT', warehouseId: annex });

      expect((await update({ status: 'SENT', lines: [{ ...invoiceBody.lines[0], quantity: 2 }] })).status).toBe(200);
      expect(await quantities()).toEqual({ [main]: 10, [annex]: 3 });
      expect(await accountBalance(org.orgId, org.accounts.inventoryAsset)).toBe(16000);
      expect(await accountBalance(org.orgId, org.accounts.cogsExpense)).toBe(4000);
      await assertTrialBalanced(org.orgId);

      expect((await update({ warehouseId: main })).status).toBe(200);
      expect(await quantities()).toEqual({ [main]: 8, [annex]: 5 });
      expect(await accountBalance(org.orgId, org.accounts.inventoryAsset)).toBe(18000);
      expect(await accountBalance(org.orgId, org.accounts.cogsExpense)).toBe(2000);
      await assertTrialBalanced(org.orgId);

      const freePo = await createPo('PO-FREE', 1, 0);
      expect((await receive(freePo, 1, annex)).status).toBe(201);
      expect(await quantities()).toEqual({ [main]: 8, [annex]: 6 });
      expect(await accountBalance(org.orgId, org.accounts.inventoryAsset)).toBe(18000);
    } finally {
      await cleanupOrg(org.orgId);
      await cleanupOrg(otherOrg.orgId);
      await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    }
  });
});
