/**
 * What each customer (AR) or vendor (AP) owes right now, worked out the same way
 * as the AR Customer Balance and AP Vendor Balance reports: posted invoices or
 * bills less what was applied to them, plus the party's opening balance, less
 * unapplied payments and credit. Used by the customer and vendor lists so their
 * "Open Balance" column agrees with those reports.
 */
import type { BillStatus, InvoiceStatus, Prisma } from '@prisma/client';
import { asMoney, toNumber } from './money';
import { readSubledgerHistory, reportDate } from './subledger-history';

type Reader = Pick<
  Prisma.TransactionClient,
  'journalEntry' | 'aRPayment' | 'aPPayment' | 'creditNote' | 'debitNote' | 'salesInvoice' | 'bill'
>;

const INVOICE_STATUSES: InvoiceStatus[] = ['SENT', 'OVERDUE', 'PAID', 'VOID'];
const BILL_STATUSES: BillStatus[] = ['OPEN', 'PENDING', 'OVERDUE', 'PAID', 'VOID'];

export async function readPartyBalances(
  db: Reader,
  kind: 'ar' | 'ap',
  orgId: string,
  parties: ReadonlyArray<{ id: string; openingBalance: unknown }>,
  asOf: Date = reportDate(null, true),
): Promise<Map<string, number>> {
  const balances = new Map<string, number>();
  if (!parties.length) return balances;
  const ids = parties.map(p => p.id);
  const select = { id: true, number: true, issueDate: true, status: true, totalAmount: true } as const;

  type Doc = { id: string; number: string; issueDate: Date; status: string; totalAmount: unknown; partyId: string };
  const documents: Doc[] = kind === 'ar'
    ? (await db.salesInvoice.findMany({
      where: { organizationId: orgId, customerId: { in: ids }, status: { in: INVOICE_STATUSES }, issueDate: { lte: asOf } },
      select: { ...select, customerId: true },
    })).map(({ customerId, ...d }) => ({ ...d, partyId: customerId }))
    : (await db.bill.findMany({
      where: { organizationId: orgId, vendorId: { in: ids }, status: { in: BILL_STATUSES }, issueDate: { lte: asOf } },
      select: { ...select, vendorId: true },
    })).map(({ vendorId, ...d }) => ({ ...d, partyId: vendorId }));

  const history = await readSubledgerHistory(db, kind, orgId, documents, asOf, ids, { includeTransactions: false });

  for (const p of parties) {
    balances.set(p.id, asMoney(toNumber(p.openingBalance) - (history.unallocated.get(p.id) ?? 0)));
  }
  for (const d of history.documents) {
    const open = toNumber(d.totalAmount) - (history.cleared.get(d.id) ?? 0);
    balances.set(d.partyId, asMoney((balances.get(d.partyId) ?? 0) + open));
  }
  return balances;
}
