import type { Prisma } from '@prisma/client';
import { InventoryDocumentType } from '@prisma/client';
import { ApiError } from './errors';
import { assertPeriodOpen } from './period-guard';
import { reverseJournalEntry } from './reverse-journal-entry';
import { restoreConsumedLayers } from './inventory-costing';
import { assertInvoiceSalesPosting, findInvoicePostingEntries } from './invoice-posting-entries';

type Tx = Prisma.TransactionClient;

const VOIDABLE_STATUSES = new Set(['SENT', 'OVERDUE']);

/**
 * Hand a sales order back when the invoice it was converted into is voided or
 * deleted: INVOICED → CONFIRMED with the link cleared, so it can be invoiced
 * again instead of staying stuck on a dead invoice.
 */
export async function releaseInvoicedSalesOrders(tx: Tx, orgId: string, invoiceId: string): Promise<void> {
  await tx.salesOrder.updateMany({
    where: { organizationId: orgId, invoiceId, status: 'INVOICED' },
    data: { status: 'CONFIRMED', invoiceId: null },
  });
}

/**
 * Void a posted sales invoice: reverse its AR-recognition and COGS journal
 * entries, put the sold stock back, and mark it VOID.
 *
 * Invoices have no journalEntryId column, so the posting entries are resolved by
 * their deterministic memos — `Sales recognition: <number>` (one) and
 * `COGS auto-post: <number>` (one per inventory line). The reversal is dated at
 * the void date and period-guarded. VOID is terminal.
 *
 * Reversing the COGS entry restores the inventory asset in the GL;
 * `restoreConsumedLayers` restores the perpetual inventory subledger by the same
 * amount, so the two stay reconciled without any new balancing post.
 *
 * Refuses draft/pending (not posted — delete instead), already-void, paid, and
 * receipt-allocated invoices (unallocate the receipts first), invoices with a
 * non-void sales return (void or delete the return first), and non-zero
 * invoices without a sales posting to reverse (e.g. migrated opening balances).
 */
export async function voidInvoice(
  tx: Tx,
  orgId: string,
  invoiceId: string,
  opts: { date: Date },
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "SalesInvoice" WHERE "id" = ${invoiceId} AND "organizationId" = ${orgId} FOR UPDATE`;
  const inv = await tx.salesInvoice.findFirst({
    where: { id: invoiceId, organizationId: orgId },
    select: {
      id: true,
      number: true,
      status: true,
      totalAmount: true,
      postingTracked: true,
      postingJournalIds: true,
      paymentAllocations: { where: { payment: { status: { not: 'VOID' } } }, select: { id: true } },
      creditNotes: { where: { status: 'APPLIED', settlementType: 'APPLY_TO_INVOICE' }, select: { id: true } },
      salesReturns: { where: { status: { not: 'VOID' } }, select: { id: true } },
    },
  });

  if (!inv) {
    throw new ApiError('Invoice not found', 404);
  }
  if (inv.status === 'VOID') {
    throw new ApiError('Invoice is already voided', 422);
  }
  if (inv.status === 'DRAFT' || inv.status === 'PENDING_APPROVAL') {
    throw new ApiError('Draft invoices are not posted — delete the invoice instead of voiding', 422);
  }
  if (inv.status === 'PAID') {
    throw new ApiError('Cannot void a paid invoice — void its receipts or applied credit notes first', 422);
  }
  if (inv.paymentAllocations.length > 0) {
    throw new ApiError('Cannot void an invoice with receipts applied — unallocate them first', 422);
  }
  if (inv.creditNotes?.length) throw new ApiError('Void the applied credit notes before voiding this invoice', 422);
  // A posted return has already restocked its goods and reversed their COGS;
  // reversing the full sale on top would restore that stock a second time.
  // Drafts and pending returns would be left pointing at a void invoice.
  if (inv.salesReturns?.length) throw new ApiError('Void or delete the sales returns on this invoice before voiding it', 422);
  if (!VOIDABLE_STATUSES.has(inv.status)) {
    throw new ApiError(`Cannot void an invoice in status ${inv.status}`, 422);
  }

  await assertPeriodOpen(tx, orgId, opts.date);

  // Resolve the AR-recognition + COGS entries (no journalEntryId column on
  // invoices; one COGS entry per inventory line) before claiming VOID, so an
  // invoice with nothing to reverse is refused while it is still untouched.
  const entries = await findInvoicePostingEntries(tx, orgId, inv);
  if (inv.postingTracked && entries.length !== inv.postingJournalIds.length) {
    throw new ApiError('Invoice posting history is incomplete — cannot safely reverse it.', 422);
  }
  assertInvoiceSalesPosting(inv, entries, 'void');

  // Atomically claim VOID before any GL/inventory side effect. The guarded
  // `updateMany` takes a row lock; a concurrent void blocks here, then sees the
  // invoice already VOID → count 0 → 409, so the reversal + restock run exactly
  // once and the ledger/inventory can never be double-reversed.
  const claim = await tx.salesInvoice.updateMany({
    where: { id: inv.id, organizationId: orgId, status: { not: 'VOID' } },
    data: { status: 'VOID' },
  });
  if (claim.count !== 1) {
    throw new ApiError('Invoice is already voided', 409);
  }

  // Stock locks precede journal numbering, matching send and edit posting.
  await restoreConsumedLayers(tx, orgId, InventoryDocumentType.SALES, inv.id, opts.date);
  for (const entry of entries) {
    await reverseJournalEntry(tx, entry.id, { date: opts.date, memo: `Void invoice: ${inv.number}` });
  }
  await releaseInvoicedSalesOrders(tx, orgId, inv.id);

}
