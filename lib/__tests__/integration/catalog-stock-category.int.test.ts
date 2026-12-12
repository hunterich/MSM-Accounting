import { afterAll, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as listItems } from '@/src/app/api/v1/items/route';
import { GET as listVendors } from '@/src/app/api/v1/vendors/route';
import { postBillToLedger } from '@/lib/bill-posting';
import { postInvoiceSend } from '@/lib/invoice-send-posting';
import { voidInvoice } from '@/lib/invoice-void';
import { prisma, createTestOrg, createItem, createVendor, createCustomer, cleanupOrg, disconnect } from './harness';

afterAll(disconnect);
const request = (path: string, orgId: string) => new NextRequest(`http://localhost/api/v1/${path}`, {
  headers: { 'x-org-id': orgId, 'x-user-id': 'catalog-qa', 'x-role-type': 'ADMIN' },
});

it('item list shows a WA shortage, its replenishment and sale reversal using net ledger quantities', async () => {
  const org = await createTestOrg({ costingMethod: 'WEIGHTED_AVERAGE', allowNegativeStock: true });
  try {
    const itemId = await createItem(org.orgId, 100);
    const vendorId = await createVendor(org.orgId), customerId = await createCustomer(org.orgId);
    const buy = async (number: string, quantity: number, price: number, day: string) => {
      const bill = await prisma.bill.create({ data: {
        organizationId: org.orgId, vendorId, number, vendorInvoiceNo: number, issueDate: new Date(day), status: 'OPEN', totalAmount: quantity * price,
        lines: { create: { lineNo: 1, itemId, description: 'Stock', quantity, price, lineTotal: quantity * price } },
      }, include: { lines: true } });
      await prisma.$transaction(tx => postBillToLedger(tx, org.orgId, bill));
    };
    const quantity = async (filter = '') => {
      const response = await listItems(request(`items${filter}`, org.orgId));
      expect(response.status).toBe(200);
      return (await response.json()).data.find((item: { id: string }) => item.id === itemId)?.currentStock;
    };
    await buy('CATALOG-IN', 5, 100, '2026-09-01');
    const invoice = await prisma.salesInvoice.create({ data: {
      organizationId: org.orgId, customerId, number: 'CATALOG-OUT', issueDate: new Date('2026-09-10'), status: 'SENT', subtotal: 2100, totalAmount: 2100,
      lines: { create: { lineNo: 1, itemId, description: 'Stock', quantity: 7, price: 300, lineSubtotal: 2100 } },
    } });
    await prisma.$transaction(tx => postInvoiceSend(tx, org.orgId, invoice.id, { allowNegativeStock: true }));
    expect(await quantity()).toBe(-2);
    expect(await quantity('?stockStatus=out')).toBe(-2);
    expect(await quantity('?stockStatus=in')).toBeUndefined();
    await buy('CATALOG-REPLENISH', 2, 120, '2026-10-02');
    expect(await quantity()).toBe(0);
    await prisma.$transaction(tx => voidInvoice(tx, org.orgId, invoice.id, { date: new Date('2026-10-20') }));
    expect(await quantity()).toBe(7);
    expect(await quantity('?stockStatus=in')).toBe(7);
  } finally { await cleanupOrg(org.orgId); }
});

it('vendor category sorting uses the displayed fallback across pages, with filters and tenant scope', async () => {
  const org = await createTestOrg(), other = await createTestOrg();
  try {
    const category = await prisma.vendorCategory.create({ data: { organizationId: org.orgId, code: 'CAT', name: 'Bravo' } });
    const [z, b, a, excluded, foreign] = await Promise.all([
      createVendor(org.orgId), createVendor(org.orgId), createVendor(org.orgId), createVendor(org.orgId), createVendor(other.orgId),
    ]);
    await prisma.vendor.update({ where: { id: z }, data: { name: 'Catalog Z', category: 'Zulu' } });
    await prisma.vendor.update({ where: { id: b }, data: { name: 'Catalog B', category: 'Stale name', categoryId: category.id } });
    await prisma.vendor.update({ where: { id: a }, data: { name: 'Catalog A', category: 'Alpha' } });
    await prisma.vendor.update({ where: { id: excluded }, data: { name: 'Other name', category: 'Aardvark' } });
    await prisma.vendor.update({ where: { id: foreign }, data: { name: 'Catalog Foreign', category: 'Aardvark' } });
    for (const [direction, expected] of [['asc', [a, b, z]], ['desc', [z, b, a]]] as const) {
      const ids: string[] = [];
      for (const page of [1, 2, 3]) {
        const response = await listVendors(request(`vendors?sortBy=category&sortDir=${direction}&page=${page}&limit=1&search=Catalog`, org.orgId));
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.total).toBe(3);
        ids.push(...body.data.map((row: { id: string }) => row.id));
      }
      expect(ids).toEqual(expected);
    }
  } finally { await cleanupOrg(org.orgId); await cleanupOrg(other.orgId); }
});
