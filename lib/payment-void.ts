import type { Prisma } from '@prisma/client';
import { ApiError } from './errors';
import { assertPeriodOpen } from './period-guard';
import { reverseJournalEntry } from './reverse-journal-entry';
import { syncApPaymentSettlement, syncArPaymentSettlement } from './settlement-status';

type Tx = Prisma.TransactionClient;

interface PaymentRow {
  id: string;
  number: string;
  status: string;
  journalEntryId: string | null;
}

interface VoidConfig {
  label: string;
  find: (tx: Tx, orgId: string, id: string) => Promise<PaymentRow | null>;
  /** Ids of the documents (invoices / bills) the payment's allocations settle. */
  settledDocumentIds: (tx: Tx, id: string) => Promise<string[]>;
  /** Re-derive PAID / reopened on those documents once the payment is VOID. */
  syncSettlement: (tx: Tx, orgId: string, id: string, documentIds: string[]) => Promise<void>;
  /**
   * Atomically claim VOID: `updateMany` guarded by `status != 'VOID'`, returning
   * the affected count. The WHERE clause takes a row lock, so a concurrent void
   * blocks here, then sees the row already VOID → count 0 → 409. This is the
   * race guard — it must run BEFORE the GL reversal so only the winner reverses.
   */
  claimVoid: (tx: Tx, orgId: string, id: string) => Promise<{ count: number }>;
}

/**
 * Shared void core: reverse the payment's posting entry, retain allocation history
 * so the settled bills/invoices revert (outstanding is derived from
 * allocations), and mark the payment VOID. Period-guarded; VOID is terminal.
 *
 * Only posted payments (those with a journal entry) can be voided — an unposted
 * draft has no GL impact and should simply be deleted.
 *
 * Concurrency-safe: the status is claimed atomically (guarded `updateMany`)
 * BEFORE `reverseJournalEntry`, so two concurrent voids cannot both reverse the
 * journal entry (which would corrupt the ledger). The pre-claim validations
 * still produce the right error messages for drafts / already-voided rows in
 * the common single-caller case; the atomic claim closes the TOCTOU race.
 */
async function voidPayment(
  tx: Tx,
  orgId: string,
  paymentId: string,
  opts: { date: Date },
  cfg: VoidConfig,
): Promise<void> {
  const payment = await cfg.find(tx, orgId, paymentId);
  if (!payment) {
    throw new ApiError(`${cfg.label} not found`, 404);
  }
  if (payment.status === 'VOID') {
    throw new ApiError(`${cfg.label} is already voided`, 422);
  }
  if (!payment.journalEntryId) {
    throw new ApiError(`${cfg.label} is not posted — delete the draft instead of voiding`, 422);
  }

  await assertPeriodOpen(tx, orgId, opts.date);

  // Atomically claim VOID before any GL side effect. A concurrent void blocks on
  // the row lock, then sees status already VOID → count 0 → 409 (no double-reverse).
  const claim = await cfg.claimVoid(tx, orgId, paymentId);
  if (claim.count !== 1) {
    throw new ApiError(`${cfg.label} is already voided`, 409);
  }

  // Capture the documents settled by the payment, so the
  // invoices/bills it had marked PAID fall back to open.
  const settledDocumentIds = await cfg.settledDocumentIds(tx, paymentId);
  // Keep the allocations as historical evidence. Current settlement queries
  // filter payment.status=COMPLETED, so VOID allocations no longer clear debt.
  await cfg.syncSettlement(tx, orgId, paymentId, settledDocumentIds);
  // Document locks precede journal numbering on both posting and reversal.
  await reverseJournalEntry(tx, payment.journalEntryId, {
    date: opts.date,
    memo: `Void ${cfg.label}: ${payment.number}`,
  });
}

const AP_CONFIG: VoidConfig = {
  label: 'AP payment',
  find: (tx, orgId, id) =>
    tx.aPPayment.findFirst({ where: { id, organizationId: orgId }, select: { id: true, number: true, status: true, journalEntryId: true } }),
  settledDocumentIds: (tx, id) =>
    tx.aPPaymentAllocation.findMany({ where: { paymentId: id }, select: { billId: true } }).then((rows) => rows.map((r) => r.billId)),
  syncSettlement: (tx, orgId, id, billIds) => syncApPaymentSettlement(tx, orgId, id, billIds),
  claimVoid: (tx, orgId, id) =>
    tx.aPPayment.updateMany({ where: { id, organizationId: orgId, status: { not: 'VOID' } }, data: { status: 'VOID' } }),
};

const AR_CONFIG: VoidConfig = {
  label: 'AR receipt',
  find: (tx, orgId, id) =>
    tx.aRPayment.findFirst({ where: { id, organizationId: orgId }, select: { id: true, number: true, status: true, journalEntryId: true } }),
  settledDocumentIds: (tx, id) =>
    tx.aRPaymentAllocation.findMany({ where: { paymentId: id }, select: { invoiceId: true } }).then((rows) => rows.map((r) => r.invoiceId)),
  syncSettlement: (tx, orgId, id, invoiceIds) => syncArPaymentSettlement(tx, orgId, id, invoiceIds),
  claimVoid: (tx, orgId, id) =>
    tx.aRPayment.updateMany({ where: { id, organizationId: orgId, status: { not: 'VOID' } }, data: { status: 'VOID' } }),
};

export function voidApPayment(tx: Tx, orgId: string, paymentId: string, opts: { date: Date }): Promise<void> {
  return voidPayment(tx, orgId, paymentId, opts, AP_CONFIG);
}

export async function voidArPayment(tx: Tx, orgId: string, paymentId: string, opts: { date: Date }): Promise<void> {
  await voidPayment(tx, orgId, paymentId, opts, AR_CONFIG);
  await undoShopeeSettlement(tx, orgId, paymentId, opts);
}

/**
 * An Unpaid Shopee invoice can be settled again after its receipt is voided.
 * Undo the first settlement too, or the next import would book its fees twice
 * and find its refund notes still tied to the voided receipt.
 */
async function undoShopeeSettlement(tx: Tx, orgId: string, paymentId: string, opts: { date: Date }): Promise<void> {
  const receipt = await tx.aRPayment.findFirst({
    where: {
      id: paymentId, organizationId: orgId, settledAt: { not: null },
      allocations: { some: { invoice: { marketplacePaymentMode: 'SETTLEMENT_IMPORT' } } },
    },
    select: { number: true, settlementJournalId: true },
  });
  if (!receipt) return;
  await tx.creditNote.updateMany({
    where: { organizationId: orgId, marketplaceRefundReceiptId: paymentId },
    data: { marketplaceRefundReceiptId: null, marketplaceRefundReconciledAt: null },
  });
  if (receipt.settlementJournalId) {
    await reverseJournalEntry(tx, receipt.settlementJournalId, {
      date: opts.date,
      memo: `Void marketplace settlement: ${receipt.number}`,
    });
  }
}
