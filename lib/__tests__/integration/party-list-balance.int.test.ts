/**
 * The customer and vendor lists' "Open Balance" column must show what each party
 * owes now, the same figure as AR Customer Balance / AP Vendor Balance, not the
 * opening balance typed in when the party was created.
 *
 * Run with:  npm run test:int -- party-list-balance
 */
import { afterAll, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma, createTestOrg, createCustomer, createVendor, cleanupOrg, disconnect } from './harness';
import { GET as arReport } from '@/src/app/api/v1/reports/ar/route';
import { GET as apReport } from '@/src/app/api/v1/reports/ap/route';
import { GET as listCustomers } from '@/src/app/api/v1/customers/route';
import { GET as getCustomer } from '@/src/app/api/v1/customers/[id]/route';
import { GET as listVendors } from '@/src/app/api/v1/vendors/route';
import { postInvoiceSend } from '../../invoice-send-posting';
import { postBillToLedger } from '../../bill-posting';
import { postArPaymentIfNeeded, postApPaymentIfNeeded } from '../../payment-posting';

afterAll(disconnect);
const date = (day: string) => new Date(`${day}T00:00:00Z`);
function request(path: string, orgId: string) {
  return new NextRequest(`http://localhost${path}`, { headers: { 'x-org-id': orgId, 'x-user-id': 'qa-party-balance', 'x-role-type': 'ADMIN' } });
}

for (const kind of ['ar', 'ap'] as const) {
  it(`${kind.toUpperCase()}: list Open Balance equals the balance report, including opening balance and unapplied payment`, async () => {
    const org = await createTestOrg();
    const ar = kind === 'ar';
    try {
      // Party A: opening 300 + two documents (1110, 500) − payment 600 applied to the first.
      // Party B: one document of 200 and an overpayment of 250 → owes −50 (a credit).
      // Party C: opening balance only, 75.
      // Party D: nothing at all → 0.
      const [a, b, c, d] = await Promise.all([1, 2, 3, 4].map(() => (ar ? createCustomer(org.orgId) : createVendor(org.orgId))));
      const setOpening = (id: string, amount: number) => ar
        ? prisma.customer.update({ where: { id }, data: { openingBalance: amount } })
        : prisma.vendor.update({ where: { id }, data: { openingBalance: amount } });
      await setOpening(a, 300);
      await setOpening(c, 75);

      let n = 0;
      const document = async (partyId: string, total: number) => {
        n += 1;
        if (ar) {
          const inv = await prisma.salesInvoice.create({ data: { organizationId: org.orgId, customerId: partyId, number: `QA-INV-${n}`,
            issueDate: date('2026-09-10'), dueDate: date('2026-09-20'), status: 'SENT', subtotal: total, totalAmount: total,
            lines: { create: [{ lineNo: 1, description: 'Service', quantity: 1, price: total }] } } });
          await prisma.$transaction(tx => postInvoiceSend(tx, org.orgId, inv.id));
          return inv.id;
        }
        const bill = await prisma.bill.create({ data: { organizationId: org.orgId, vendorId: partyId, number: `QA-BILL-${n}`,
          issueDate: date('2026-09-10'), dueDate: date('2026-09-20'), status: 'OPEN', subtotal: total, totalAmount: total,
          lines: { create: [{ lineNo: 1, accountId: org.accounts.cogsExpense, description: 'Service', quantity: 1, price: total, lineTotal: total }] } }, include: { lines: true } });
        await prisma.$transaction(tx => postBillToLedger(tx, org.orgId, bill));
        return bill.id;
      };
      const pay = async (partyId: string, total: number, docId: string, applied: number) => {
        n += 1;
        const payment = ar
          ? await prisma.aRPayment.create({ data: { organizationId: org.orgId, customerId: partyId, number: `QA-PAY-${n}`, date: date('2026-09-15'),
            status: 'COMPLETED', totalAmount: total, allocations: { create: [{ invoiceId: docId, amountApplied: applied }] } } })
          : await prisma.aPPayment.create({ data: { organizationId: org.orgId, vendorId: partyId, number: `QA-PAY-${n}`, date: date('2026-09-15'),
            status: 'COMPLETED', totalAmount: total, allocations: { create: [{ billId: docId, amountApplied: applied }] } } });
        await prisma.$transaction(tx => ar ? postArPaymentIfNeeded(tx, org.orgId, payment.id) : postApPaymentIfNeeded(tx, org.orgId, payment.id));
      };

      const a1 = await document(a, 1110);
      await document(a, 500);
      await pay(a, 600, a1, 600);
      const b1 = await document(b, 200);
      await pay(b, 250, b1, 200);

      // Make one party inactive: its balance must still show on the list.
      if (ar) await prisma.customer.update({ where: { id: b }, data: { status: 'INACTIVE' } });
      else await prisma.vendor.update({ where: { id: b }, data: { status: 'INACTIVE' } });

      const list = ar ? listCustomers : listVendors;
      const res = await list(request(`/api/v1/${ar ? 'customers' : 'vendors'}?status=ALL&withBalance=1&limit=100`, org.orgId));
      expect(res.status).toBe(200);
      const rows: Array<{ id: string; balance: number }> = (await res.json()).data;
      const listed = new Map(rows.map(r => [r.id, r.balance]));
      expect(Object.fromEntries([a, b, c, d].map((id, i) => [`party${i}`, listed.get(id)]))).toEqual({
        party0: 1310, party1: -50, party2: 75, party3: 0,
      });

      // Same figures as the balance report (which leaves out zero balances).
      const report = await (await (ar ? arReport : apReport)(request(`/api/v1/reports?type=${ar ? 'customer-balance' : 'vendor-balance'}`, org.orgId))).json();
      const reported = new Map<string, number>(report.rows.map((r: Record<string, unknown>) => [String(r[ar ? 'customerId' : 'vendorId']), Number(r.outstandingAmount)]));
      for (const id of [a, b, c, d]) expect(listed.get(id)).toBe(reported.get(id) ?? 0);

      // Without withBalance the list stays as before: no balance work for pickers.
      const plain = await (await list(request(`/api/v1/${ar ? 'customers' : 'vendors'}?status=ALL&limit=100`, org.orgId))).json();
      expect(plain.data.every((r: Record<string, unknown>) => !('balance' in r))).toBe(true);

      if (ar) {
        // The detail view loads any customer by id, inactive included, with its balance.
        const detail = await getCustomer(request(`/api/v1/customers/${b}?withBalance=1`, org.orgId), { params: Promise.resolve({ id: b }) });
        expect(await detail.json()).toMatchObject({ id: b, status: 'INACTIVE', balance: -50 });
      }
    } finally {
      await cleanupOrg(org.orgId);
    }
  });
}
