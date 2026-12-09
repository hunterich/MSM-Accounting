/**
 * Settlement reconciliation service (wallet model).
 *
 * The order-import (②, `lib/marketplace-import.ts`) already booked, per order:
 * a sales invoice, then a settlement *receipt* (`ARPayment`) into the
 * connection's wallet (`holdingAccount`) — so the wallet holds a debit equal to
 * the order's gross X. This service reads the platform settlement statement and,
 * per settled order, books the platform fees against that same wallet, dropping
 * it from X to the order's net released N. The net stays in the wallet to be
 * withdrawn to the real bank later; the settlement itself never touches a real
 * bank account.
 *
 * Per order, in its OWN transaction (so one bad order does not roll back the
 * batch):
 *   1. Find ②'s invoice + receipt by `poNumber`. No match → skip.
 *   2. If the receipt is already settled (`settledAt`) → idempotent no-op.
 *   3. Build fee lines from the connection's form-configured `ShopMappings`
 *      (one line per non-zero charge), routing each canonical fee key to its
 *      GL account; income-type keys credit, fee/cost keys debit.
 *   4. Credit the wallet by (X − N − linked refunds), avoiding a second refund.
 *   5. Compare the payout with the same rounded amounts used by the GL.
 *      Report discrepancies unless an explicit legacy adjustment was requested.
 *   6. Post the balanced entry and stamp `settledAt` + `settlementJournalId` on
 *      the receipt.
 *
 * Fee recording (#222): with `feeRecording: 'manual'` the platform's own fees
 * (MANUAL_FEE_KEYS, PPN included) get no journal line and stay in the wallet.
 * The user records them later in a payment journal from the platform
 * statement (debit fee expense, credit the wallet). The payout check still
 * runs, so the statement must add up exactly as in automatic mode. A settled
 * receipt is never settled again, so switching modes cannot post fees twice.
 *
 * All GL posting reuses `postJournalEntry`; this module writes no journal code
 * of its own beyond assembling the lines.
 */
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';
import { postJournalEntry, type JournalLineInput } from '@/lib/journal-posting';
import { MoneyDecimal, roundMoneyDecimal } from './money-decimal';
import { normalizeJournalAmounts } from './journal-amounts';
import { FEE_GROUP_LABELS, FEE_LINES, KEY_TO_SLOT, PPN_BEARING_FEE_KEYS, SETTLEMENT_INCOME_KEYS, SettlementFeeKey, detailedFeeAccount, feeRecordingOf, groupFeeAccount, isManualFee, type FeeRecording } from '@/src/utils/settlementMapping';
import { assertPeriodOpen } from './period-guard';
import { matchMarketplaceRefund } from './marketplace-refund';
import { createMarketplaceReceipt } from './marketplace-receipt';
import { loadBankPostingContext } from './bank-transaction-posting';
import { resolveBankLinkedAssetAccountId } from './account-defaults';

/** Largest payout difference treated as marketplace rounding (whole rupiah per item line). */
export const SETTLEMENT_ROUNDING_LIMIT = new MoneyDecimal(5);

const INCOME_KEYS = SETTLEMENT_INCOME_KEYS;

export interface SettlementOrderInput {
  orderId: string;
  /** Calendar date on which this order's settlement was released, YYYY-MM-DD. */
  settlementDate?: string;
  netReleased: string | number;
  /** Canonical fee key → amount. TikTok can supply negative amounts for reversals. */
  charges: Record<string, string | number>;
  /** A later refund debit only; it must not contain the original payout again. */
  refundOnly?: boolean;
  refundCreditNoteNumbers?: string[];
  /** Only an explicit false permits the legacy adjustment-account fallback. */
  requireMappedCharges?: boolean;
}

export interface SettlementResult {
  /** How this import recorded the platform's fees. */
  feeRecording: FeeRecording;
  /** Manual fee recording: fees left in the wallet by the orders posted now, for the user's journal. */
  feesToJournal: string;
  posted: number;
  alreadySettled: number;
  skipped: Array<{ orderId: string; netReleased: number }>;
  failed: Array<{ orderId: string; reason: string }>;
}

function settlementDate(value: string | undefined): Date {
  const dateText = value ?? '';
  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== dateText) {
    throw new Error('Enter the actual settlement date in YYYY-MM-DD format.');
  }
  return date;
}

export async function importSettlement(
  orgId: string,
  userId: string,
  connectionId: string,
  input: { orders: SettlementOrderInput[] },
): Promise<SettlementResult> {
  const conn = await prisma.ecommerceConnection.findFirst({
    where: { id: connectionId, organizationId: orgId },
  });
  if (!conn) throw new Error('Connection not found');
  if (!conn.holdingAccountId) throw new Error('Connection has no settlement/holding account');
  const holdingAccountId = conn.holdingAccountId;
  let holdingGlAccount: Promise<string | null> | undefined;

  const m =
    conn.mappings && typeof conn.mappings === 'object' && !Array.isArray(conn.mappings)
      ? (conn.mappings as Record<string, Record<string, string | null>>)
      : {};
  const adjustmentAccountId = m.fees?.adjustmentAccountId || null;
  // Marketplaces round each item line to whole rupiah, so a payout can miss the
  // invoice by a rupiah or two. With a rounding account on the shop, that small
  // difference posts there instead of stopping the order.
  const roundingAccountId = m.others?.roundingAccountId || null;
  const detailed = (m as { feeBreakdown?: unknown }).feeBreakdown === 'detailed';
  const recording = feeRecordingOf(m as { feeRecording?: unknown });
  // Detailed breakdown: a fee line's own account; otherwise its group account.
  const mappedAccountFor = (key: SettlementFeeKey): string | null =>
    detailedFeeAccount(m, key) ?? groupFeeAccount(m, key);
  const accountFor = (key: SettlementFeeKey): string | null => mappedAccountFor(key) || adjustmentAccountId;
  const lineLabels = new Map(FEE_LINES[conn.platform === 'TIKTOK' ? 'TIKTOK' : 'SHOPEE'].map((line) => [line.key, line.label]));
  const feeLabel = (key: SettlementFeeKey): string => {
    const own = detailedFeeAccount(m, key);
    if (detailed && own) return lineLabels.get(key) ?? key;
    const [group, field] = KEY_TO_SLOT[key];
    return FEE_GROUP_LABELS[`${group}.${field}`] ?? lineLabels.get(key) ?? key;
  };

  // PPN on the platform's fees (#244): off unless the shop says its fees include
  // PPN, in which case each PPN-bearing fee posts net and the PPN goes to input tax.
  const taxMapping = (conn.mappings && typeof conn.mappings === 'object' && !Array.isArray(conn.mappings)
    ? (conn.mappings as { tax?: { feesIncludePpn?: unknown; feePpnRate?: unknown; inputTaxAccountId?: unknown } }).tax
    : undefined) ?? {};
  let feePpn: { rate: Prisma.Decimal; accountId: string } | null = null;
  // Every PPN-bearing fee is a manual fee, so manual recording never splits PPN.
  if (taxMapping.feesIncludePpn === true && recording === 'automatic') {
    const rate = new MoneyDecimal(typeof taxMapping.feePpnRate === 'number' ? taxMapping.feePpnRate : 11);
    const accountId = typeof taxMapping.inputTaxAccountId === 'string' ? taxMapping.inputTaxAccountId : '';
    const account = accountId ? await prisma.account.findFirst({
      where: { id: accountId, organizationId: orgId, isActive: true, isPostable: true, type: 'ASSET' }, select: { id: true },
    }) : null;
    if (!rate.gt(0) || rate.gt(20)) throw new Error('The PPN rate for marketplace fees must be above 0 and at most 20%.');
    if (!account) throw new Error('Choose an active, postable input tax (PPN Masukan) asset account in the shop settings before importing a settlement with fees that include PPN.');
    feePpn = { rate, accountId: account.id };
  }

  const result: SettlementResult = { feeRecording: recording, feesToJournal: '0.00', posted: 0, alreadySettled: 0, skipped: [], failed: [] };
  let feesToJournal = new MoneyDecimal(0);

  for (const order of input.orders) {
    try {
      const netReleased = roundMoneyDecimal(order.netReleased);
      const strict = order.requireMappedCharges !== false;
      // Fees this order leaves in the wallet under manual recording (debit-positive).
      let manualFees = new MoneyDecimal(0);
      const outcome = await prisma.$transaction(
        async (tx): Promise<'posted' | 'skipped' | 'already'> => {
          manualFees = new MoneyDecimal(0);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([orgId, order.orderId])}, 0))`;
          // 1. Find ②'s invoice (gross X) for this marketplace order.
          const invoice = await tx.salesInvoice.findFirst({
            where: { organizationId: orgId, poNumber: order.orderId, status: { not: 'VOID' } },
            select: {
              id: true, number: true, totalAmount: true, customerId: true, status: true,
              marketplaceConnectionId: true, marketplacePaymentMode: true,
            },
          });
          if (!invoice) return 'skipped';
          if (invoice.marketplacePaymentMode && invoice.marketplaceConnectionId !== connectionId) return 'skipped';
          if (invoice.marketplacePaymentMode === 'DIRECT') {
            throw new Error('This Shopee invoice uses Paid. Record its fees in a manual payment journal.');
          }
          const gross = new MoneyDecimal(invoice.totalAmount);

          // 2. Reuse the original wallet receipt or create it on the actual
          // release date for Shopee invoices imported with Unpaid.
          let alloc = await tx.aRPaymentAllocation.findFirst({
            where: { invoiceId: invoice.id, payment: { organizationId: orgId, ecommerceConnectionId: connectionId, source: 'MARKETPLACE_IMPORT', status: 'COMPLETED' } },
            select: { paymentId: true, amountApplied: true },
          });
          if (!alloc) {
            const unverified = await tx.aRPaymentAllocation.findFirst({
              // A voided receipt no longer settles an Unpaid Shopee invoice.
              // voidArPayment has already reversed its settlement journal.
              where: {
                invoiceId: invoice.id,
                ...(invoice.marketplacePaymentMode === 'SETTLEMENT_IMPORT' ? { payment: { status: { not: 'VOID' } } } : {}),
              },
              select: { paymentId: true },
            });
            if (unverified) throw new Error('The allocated receipt cannot be verified as a completed import for this shop. It may be a legacy receipt; review its provenance before settlement.');
            if (invoice.marketplacePaymentMode !== 'SETTLEMENT_IMPORT') return 'skipped';
            if (order.refundOnly) throw new Error('Reconcile the original payout before importing a later refund.');
            if ((invoice.status !== 'SENT' && invoice.status !== 'OVERDUE') || !gross.gt(0)) {
              throw new Error('Review the open Shopee invoice before creating a settlement receipt.');
            }
            const date = settlementDate(order.settlementDate);
            holdingGlAccount ??= loadBankPostingContext(prisma, orgId).then(ctx =>
              resolveBankLinkedAssetAccountId(ctx.bankAccounts, ctx.accounts, ctx.settings, holdingAccountId));
            const depositAccountId = await holdingGlAccount;
            if (!depositAccountId) throw new Error('Link the Shopee holding account to an active cash or bank GL account before importing settlement.');
            const payment = await createMarketplaceReceipt(tx, {
              orgId, connectionId, orderNo: order.orderId, invoiceId: invoice.id,
              customerId: invoice.customerId, date, total: gross, depositAccountId,
            });
            alloc = { paymentId: payment.id, amountApplied: gross };
          }
          const receipt = await tx.aRPayment.findFirst({
            where: { id: alloc.paymentId, organizationId: orgId, ecommerceConnectionId: connectionId, source: 'MARKETPLACE_IMPORT', status: 'COMPLETED' },
            select: { id: true, settledAt: true, depositAccountId: true, journalEntryId: true, totalAmount: true },
          });
          if (!receipt) throw new Error('The allocated receipt cannot be verified as a completed import for this shop. It may be a legacy receipt; review its provenance before settlement.');
          if (!receipt.depositAccountId || !receipt.journalEntryId) throw new Error('The original settlement account is missing from this receipt; review it before settlement.');

          if (!gross.eq(alloc.amountApplied) || !gross.eq(receipt.totalAmount)) {
            throw new Error('The saved invoice, original marketplace receipt and allocation differ. Review the clearing balance before settlement.');
          }

          const rawRefund = new MoneyDecimal(order.charges.refund ?? 0);
          if (rawRefund.lt(0)) throw new Error('Refund must be a positive magnitude.');
          const refund = roundMoneyDecimal(rawRefund);
          if ((order.refundOnly || order.refundCreditNoteNumbers?.length || rawRefund.gt(0)) && refund.lte(0)) throw new Error('Enter a positive refund amount at posting precision.');
          const matched = refund.gt(0) ? await matchMarketplaceRefund(tx, {
            orgId, invoiceId: invoice.id, receiptId: receipt.id, walletAccountId: receipt.depositAccountId,
            amount: refund, noteNumbers: order.refundCreditNoteNumbers ?? [],
          }) : null;
          if (order.refundOnly) {
            if (!receipt.settledAt) throw new Error('Reconcile the original payout before importing a later refund.');
            if (!netReleased.plus(refund).isZero() ||
                Object.entries(order.charges).some(([key, amount]) => key !== 'refund' && !new MoneyDecimal(amount).isZero())) {
              throw new Error('A later refund row must contain only the refund debit (net released = minus refund). Review fees and other adjustments separately.');
            }
            if (matched!.alreadyReconciled) return 'already';
            await tx.creditNote.updateMany({ where: { id: { in: matched!.noteIds } }, data: {
              marketplaceRefundReceiptId: receipt.id, marketplaceRefundReconciledAt: new Date(),
            } });
            // The refund note already credited the wallet. No second expense or JE.
            return 'posted';
          }
          if (receipt.settledAt) {
            if (matched && !matched.alreadyReconciled) throw new Error('This order is already settled. Import the later refund using refund-only mode.');
            return 'already';
          }
          if (matched?.alreadyReconciled) throw new Error('This refund was already reconciled; review the original settlement.');

          // 3. Route each non-zero charge to its account; one GL line per account
          //    and direction, so several fee lines on one account post together.
          const lines: JournalLineInput<Prisma.Decimal.Value>[] = [];
          const feeLines = new Map<string, { accountId: string; net: Prisma.Decimal; labels: string[] }>();
          let feeInputTax = new MoneyDecimal(0);
          for (const [k, value] of Object.entries(order.charges)) {
            const key = k as SettlementFeeKey;
            if (key === 'refund') continue; // already posted by the linked credit note
            const rawAmount = new MoneyDecimal(value);
            if (rawAmount.isZero()) continue;
            if (rawAmount.lt(0) && conn.platform !== 'TIKTOK') throw new Error(`Invalid negative magnitude for ${key}; review before posting.`);
            if (!Object.hasOwn(KEY_TO_SLOT, key)) {
              if (strict) throw new Error(`Unrecognised settlement charge ${key}; review before posting.`);
              continue;
            }
            const signedAmount = roundMoneyDecimal(rawAmount);
            if (signedAmount.isZero()) continue;
            if (isManualFee(recording, key)) {
              // Withheld by the platform, recorded later by the user: no line.
              manualFees = manualFees.plus(signedAmount);
              continue;
            }
            if (key === 'growthXtraFee' && !mappedAccountFor(key)) {
              throw new Error('Select a Growth Xtra fee account in the shop connection before importing this settlement.');
            }
            if (strict && !mappedAccountFor(key)) {
              throw new Error(`Configure the account for ${key} in the shop connection before importing this settlement.`);
            }
            const acct = accountFor(key);
            if (!acct) continue;
            const income = INCOME_KEYS.includes(key);
            const credit = income !== signedAmount.isNegative();
            // PPN included in a platform fee: fee × rate / (100 + rate), rounded per fee
            // so net + PPN equals the statement amount exactly.
            const ppn = feePpn && !income && PPN_BEARING_FEE_KEYS.has(key)
              ? roundMoneyDecimal(signedAmount.mul(feePpn.rate).div(feePpn.rate.plus(100)))
              : new MoneyDecimal(0);
            feeInputTax = feeInputTax.plus(ppn);
            const amount = signedAmount.minus(ppn).abs();
            if (amount.isZero()) continue;
            // Debit-positive net per account and side of the statement.
            const label = feeLabel(key);
            const entryKey = `${acct}|${income ? 'income' : 'fee'}`;
            const entry = feeLines.get(entryKey) ?? { accountId: acct, net: new MoneyDecimal(0), labels: [] };
            entry.net = entry.net.plus(credit ? amount.negated() : amount);
            if (!entry.labels.includes(label)) entry.labels.push(label);
            feeLines.set(entryKey, entry);
          }
          for (const { accountId, net, labels } of feeLines.values()) {
            if (net.isZero()) continue;
            lines.push({
              accountId,
              description: `${labels.join(', ')} - ${invoice.number}`,
              debit: net.gt(0) ? net : 0,
              credit: net.lt(0) ? net.negated() : 0,
            });
          }
          if (feePpn && !feeInputTax.isZero()) {
            lines.push({
              accountId: feePpn.accountId,
              description: `PPN Masukan on marketplace fees - ${invoice.number}`,
              debit: feeInputTax.gt(0) ? feeInputTax : 0,
              credit: feeInputTax.lt(0) ? feeInputTax.negated() : 0,
            });
          }

          // 4. Credit the difference still unbooked after linked refund notes.
          //    Manual fees stay in the wallet until the user's own journal.
          //    Legacy invoices (no payment mode) always get a wallet line, but not
          //    a zero one when every charge was left to journal manually: that
          //    order has nothing to post.
          const walletCredit = gross.minus(netReleased).minus(refund).minus(manualFees);
          if (!walletCredit.isZero() || (!invoice.marketplacePaymentMode && manualFees.isZero())) {
            lines.push({
              accountId: receipt.depositAccountId,
              description: `Wallet settlement - ${invoice.number}`,
              debit: walletCredit.lt(0) ? walletCredit.negated() : 0,
              credit: walletCredit.gt(0) ? walletCredit : 0,
            });
          }

          // 5. Validate at the precision the journal actually stores.
          const { totalDebit, totalCredit } = normalizeJournalAmounts(lines);
          const plug = totalCredit.minus(totalDebit);
          if (!plug.isZero() && roundingAccountId && plug.abs().lte(SETTLEMENT_ROUNDING_LIMIT)) {
            lines.push({
              accountId: roundingAccountId,
              description: `Settlement rounding - ${invoice.number}`,
              debit: plug.gt(0) ? plug : 0,
              credit: plug.lt(0) ? plug.negated() : 0,
            });
          } else if (!plug.isZero()) {
            if (strict) {
              const expected = netReleased.plus(plug);
              throw new Error(`Payout for ${order.orderId} differs by Rp${plug.abs().toFixed(2)} (statement Rp${netReleased.toFixed(2)}, expected Rp${expected.toFixed(2)} from the invoice and mapped charges). Please review the source documents before posting.`);
            }
            if (!adjustmentAccountId) {
              throw new Error(
                `Settlement for ${order.orderId} does not balance and no adjustment account is configured`,
              );
            }
            lines.push({
              accountId: adjustmentAccountId,
              description: `Settlement adjustment - ${invoice.number}`,
              debit: plug.gt(0) ? plug : 0,
              credit: plug.lt(0) ? plug.negated() : 0,
            });
          }

          // 6. Post and stamp the receipt as settled.
          // Treat the statement's local calendar date as a date-only value, not
          // a server-local timestamp (which can shift the accounting period).
          const settledOn = settlementDate(order.settlementDate);
          // The receipt retains the import timestamp; the journal uses the
          // statement date, already stored as a Jakarta accounting date.
          const settledAt = new Date();
          await assertPeriodOpen(tx, orgId, settledOn);
          const je = lines.length ? await postJournalEntry(tx, {
            organizationId: orgId,
            date: settledOn,
            memo: manualFees.isZero()
              ? `Settlement: ${invoice.number}`
              : `Settlement: ${invoice.number} (fees Rp${manualFees.toFixed(2)} to journal manually)`,
            source: 'SYSTEM',
            lines,
          }) : null;
          await tx.aRPayment.update({
            where: { id: receipt.id },
            data: { settledAt, settlementJournalId: je?.id ?? null },
          });
          if (matched) await tx.creditNote.updateMany({ where: { id: { in: matched.noteIds } }, data: {
            marketplaceRefundReceiptId: receipt.id, marketplaceRefundReconciledAt: new Date(),
          } });
          return 'posted';
        },
      );

      if (outcome === 'posted') {
        result.posted += 1;
        feesToJournal = feesToJournal.plus(manualFees);
      }
      else if (outcome === 'already') result.alreadySettled += 1;
      else result.skipped.push({ orderId: order.orderId, netReleased: netReleased.toNumber() });
    } catch (error) {
      result.failed.push({
        orderId: order.orderId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  result.feesToJournal = feesToJournal.toFixed(2);
  return result;
}
