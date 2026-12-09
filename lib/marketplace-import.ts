/**
 * Marketplace import orchestrator.
 *
 * Turns parsed Shopee/TikTok orders into real, GL-posted sales. For each order,
 * in its OWN transaction (so one bad order does not roll back the batch):
 *   1. Skip orders already imported (idempotent by `poNumber`).
 *   2. Reject the whole order if any line maps to an INACTIVE item.
 *   3. Build totals via the shared calculator and create a DRAFT SalesInvoice.
 *   4. Finalize to SENT — posts revenue + per-line COGS, allowing negative stock
 *      since imported items may have 0 stock.
 *   5. Record a settlement receipt (ARPayment) into the connection's holding
 *      account, marking the invoice PAID.
 *
 * All GL posting reuses the shared finalize helpers — this module writes no
 * journal lines of its own. The settlement GL account is resolved ONCE per batch
 * (holdingAccountId is constant), then reused for every order's receipt.
 */
import { prisma } from './prisma';
import { assertSupportedOrderImportPlatform } from './marketplace-platform';
import { ApiError } from './errors';
import { marketplaceReviewContext } from './marketplace-review-context';
import { calculateInvoiceTotals } from './invoice-totals';
import { MoneyDecimal, roundMoneyDecimal } from './money-decimal';
import { nextInvoiceNumber } from './invoice-number';
import { postInvoiceSend } from './invoice-send-posting';
import { createMarketplaceReceipt } from './marketplace-receipt';
import { shopeePaymentMode } from './marketplace-payment-mode';
import { loadBankPostingContext } from './bank-transaction-posting';
import { resolveBankLinkedAssetAccountId } from './account-defaults';
import { isMarketplaceReversalStatus, isMarketplaceShippedStatus } from '@/src/utils/marketplaceLifecycle';

export interface ImportOrderLine {
  itemId: string;
  description: string;
  sku: string;
  quantity: string | number;
  unitPrice: string | number;
  /** Seller-side line total from the export, before the connection's PPN treatment. */
  sourceLineAmount?: string | number;
}

export interface ImportOrder {
  orderNo: string;
  issueDate: string;
  /** Actual dispatch date. When supplied, it controls every posting date. */
  shipmentDate?: string;
  orderStatus?: string;
  /** Lines Shopee reports as returned; the sale is still imported in full. */
  returns?: ImportReturnLine[];
  shippingAddress?: string;
  shippingCarrier?: string;
  trackingNumber?: string;
  lines: ImportOrderLine[];
}

export interface ImportReturnLine {
  sku: string;
  description: string;
  quantity: string | number;
  status: string;
}

/** Plain list of returned lines, e.g. "211F ×1 (Permintaan Disetujui); 211N ×1". */
export function describeMarketplaceReturns(returns: readonly ImportReturnLine[]): string {
  return returns.map((r) => {
    const qty = Number(r.quantity) > 0 ? ` ×${Number(r.quantity)}` : ' (quantity not stated)';
    return `${r.sku || r.description}${qty}${r.status ? ` (${r.status})` : ''}`;
  }).join('; ');
}

/**
 * Invoice note for an order Shopee reports a return on. The shipped sale is
 * booked in full; the return is a separate, linked sales return and credit note,
 * recorded once the goods are received. Settlement matches Shopee's refund to it.
 */
export function marketplaceReturnNote(returns: readonly ImportReturnLine[]): string {
  return `Shopee return: ${describeMarketplaceReturns(returns)}. Record a sales return for these items from this invoice when the goods are received; settlement matches Shopee's refund to its credit note.`;
}

export interface ImportOptions {
  /** Override the connection's default customer for these orders. */
  customerId?: string;
  /** Record a settlement receipt into the connection's holding account. */
  recordPayment: boolean;
}

export interface ImportResult {
  created: number;
  logisticsUpdated: number;
  skipped: number;
  failed: Array<{ orderNo: string; reason: string }>;
  /** Imported (or already imported) orders with a Shopee return still to record. */
  returnsToRecord: Array<{ orderNo: string; invoiceNumber: string; items: string }>;
}

export function calculateMarketplaceOrderTotals(
  order: ImportOrder,
  org: Parameters<typeof calculateInvoiceTotals>[1],
  taxInclusive: boolean,
) {
  return calculateInvoiceTotals(
    {
      lines: order.lines.map((line) => ({
        itemId: line.itemId,
        description: line.description,
        code: line.sku || null,
        quantity: line.quantity,
        unit: 'PCS',
        price: line.unitPrice,
        discountPct: 0,
        // Unit price can be a rounded display value or derived by dividing the
        // source total by quantity. Prefer the seller-side amount when available.
        lineSubtotal: roundMoneyDecimal(line.sourceLineAmount ?? new MoneyDecimal(line.quantity).mul(line.unitPrice)),
      })),
      tax: { inclusive: taxInclusive },
    },
    org,
  );
}

export async function importMarketplaceOrders(
  orgId: string,
  userId: string,
  connectionId: string,
  orders: ImportOrder[],
  options: ImportOptions,
  expectedReviewContext?: string,
): Promise<ImportResult> {
  const result: ImportResult = { created: 0, logisticsUpdated: 0, skipped: 0, failed: [], returnsToRecord: [] };

  // Load the connection ONCE up front; it is constant across the batch.
  const conn = await prisma.ecommerceConnection.findFirst({
    where: { id: connectionId, organizationId: orgId },
    select: { id: true, platform: true, customerId: true, holdingAccountId: true, mappings: true, salesTypeId: true },
  });
  if (!conn) {
    throw new Error(`Ecommerce connection not found: ${connectionId}`);
  }
  assertSupportedOrderImportPlatform(conn.platform);

  const paymentMode = shopeePaymentMode(conn.platform, conn.mappings);
  const recordPayment = paymentMode ? paymentMode === 'DIRECT' : options.recordPayment;
  if ((paymentMode || recordPayment) && !conn.holdingAccountId) {
    throw new Error('Choose a settlement/holding account for this shop before importing orders.');
  }

  const customerId = options.customerId || conn.customerId;
  if (!customerId) {
    throw new Error('No customer to attribute imported orders to: set a default customer on the connection or pass options.customerId');
  }

  // Org tax defaults (read once) feed calculateInvoiceTotals. Tax-inclusive is a
  // per-connection setting stored in the `mappings` JSON (`vatInclusive`).
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { taxEnabled: true, taxDefaultRate: true, taxInclusiveByDefault: true },
  });
  if (!org) {
    throw new Error(`Organization not found: ${orgId}`);
  }
  const taxInclusive = Boolean(
    conn.mappings && typeof conn.mappings === 'object' && !Array.isArray(conn.mappings)
      ? (conn.mappings as Record<string, unknown>).vatInclusive
      : false,
  );
  if (expectedReviewContext !== undefined && expectedReviewContext !== marketplaceReviewContext(conn, org, taxInclusive)) {
    throw new ApiError('Shop or tax settings changed since the review. Review the import again before posting.', 409);
  }

  // Resolve the connection's holding BankAccount to its GL asset account ONCE —
  // holdingAccountId is constant for the whole batch. `EcommerceConnection.holdingAccountId`
  // is a BankAccount id (not a GL Account id), and `postArPaymentIfNeeded` passes
  // `depositAccountId` straight to the ledger, so we map it here the same way
  // bank-transaction posting does. If it resolves null, postArPaymentIfNeeded
  // falls back to the org default bankAsset account.
  let settlementGlAccountId: string | null = null;
  if (recordPayment && conn.holdingAccountId) {
    const ctx = await loadBankPostingContext(prisma, orgId);
    settlementGlAccountId = resolveBankLinkedAssetAccountId(
      ctx.bankAccounts,
      ctx.accounts,
      ctx.settings,
      conn.holdingAccountId,
    );
    if (paymentMode === 'DIRECT' && !settlementGlAccountId) {
      throw new Error('Link the Shopee holding account to an active cash or bank GL account before importing paid orders.');
    }
  }

  for (const order of orders) {
    let invoiceNumber = '';
    try {
      // The tx callback returns a discriminator; counters are updated AFTER the
      // transaction commits (mirrors payment-posting) so a Prisma retry of the
      // callback can never double-count.
      const outcome = await prisma.$transaction(async (tx): Promise<'created' | 'logistics_updated' | 'skipped'> => {
        // Serialize the duplicate check and posting for this company/order.
        // The same key spans connections because the existing duplicate rule
        // treats order numbers as company-wide. The lock lasts until commit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([orgId, order.orderNo])}, 0))`;
        // 1. Idempotency — skip orders already imported (ignore VOID re-use).
        const existing = await tx.salesInvoice.findFirst({
          where: {
            organizationId: orgId,
            poNumber: order.orderNo,
            status: { not: 'VOID' },
          },
          select: { id: true, number: true, shippingAddress: true, shippingCarrier: true, trackingNumber: true },
        });
        if (existing) {
          invoiceNumber = existing.number;
          if (order.orderStatus && isMarketplaceReversalStatus(order.orderStatus)) {
            throw new Error('This imported order needs a linked sales return and credit note. Confirm goods received before restocking; reconcile the credit note with the settlement refund.');
          }
          // A repeat export can enrich a previously imported invoice without
          // touching its amounts, status, inventory, payment, or journal.
          const logistics = {
            ...(!existing.shippingAddress && order.shippingAddress ? { shippingAddress: order.shippingAddress } : {}),
            ...(!existing.shippingCarrier && order.shippingCarrier ? { shippingCarrier: order.shippingCarrier } : {}),
            ...(!existing.trackingNumber && order.trackingNumber ? { trackingNumber: order.trackingNumber } : {}),
          };
          if (Object.keys(logistics).length > 0) {
            await tx.salesInvoice.update({ where: { id: existing.id }, data: logistics });
            return 'logistics_updated';
          }
          return 'skipped';
        }

        // Never turn a cancellation/return export into a new positive sale.
        if (order.orderStatus && isMarketplaceReversalStatus(order.orderStatus)) return 'skipped';
        if (order.orderStatus && !isMarketplaceShippedStatus(order.orderStatus) && !order.shipmentDate) {
          throw new Error('This order has no confirmed shipment. Supply the verified dispatch date before importing it.');
        }

        // 2. Inactive guard — reject the WHOLE order if any line maps to an
        // inactive item. (A blocked order posts nothing; it lands in `failed`.)
        const itemIds = Array.from(
          new Set(order.lines.map((l) => l.itemId).filter((id): id is string => Boolean(id))),
        );
        const items = await tx.item.findMany({
          where: { id: { in: itemIds }, organizationId: orgId },
          select: { id: true, name: true, isActive: true },
        });
        const itemsById = new Map(items.map((i) => [i.id, i]));
        for (const line of order.lines) {
          const item = itemsById.get(line.itemId);
          if (!item) {
            throw new Error(`Order line references an unknown product: ${line.itemId}`);
          }
          if (!item.isActive) {
            throw new Error(`Order contains an inactive product: ${item.name}`);
          }
        }

        // 3. Totals via the shared calculator (same shape the UI route builds).
        const totals = calculateMarketplaceOrderTotals(order, org, taxInclusive);

        const issueDate = new Date(order.shipmentDate || order.issueDate);
        if (Number.isNaN(issueDate.getTime())) {
          throw new Error(`Invalid order date: ${order.issueDate}`);
        }

        const number = await nextInvoiceNumber(tx, orgId);
        invoiceNumber = number;

        const invoice = await tx.salesInvoice.create({
          data: {
            organizationId: orgId,
            createdById: userId,
            number,
            customerId,
            poNumber: order.orderNo,
            ...(paymentMode ? { marketplaceConnectionId: conn.id, marketplacePaymentMode: paymentMode } : {}),
            shippingAddress: order.shippingAddress || null,
            shippingCarrier: order.shippingCarrier || null,
            trackingNumber: order.trackingNumber || null,
            notes: order.returns?.length ? marketplaceReturnNote(order.returns) : null,
            issueDate,
            shippingDate: issueDate,
            // The optional same-date receipt clears AR into the marketplace asset.
            dueDate: issueDate,
            currency: 'IDR',
            status: 'DRAFT',
            // Stamp the connection's sales type onto imported invoices so
            // marketplace revenue is attributable by channel in reporting.
            salesTypeId: conn.salesTypeId ?? null,
            discountPct: totals.discountPct,
            subtotal: totals.subtotal,
            discountAmount: totals.discountAmount,
            taxEnabled: totals.taxEnabled,
            taxInclusive: totals.taxInclusive,
            taxRate: totals.taxRate,
            taxAmount: totals.taxAmount,
            totalAmount: totals.totalAmount,
            lines: { create: totals.lines },
          },
          select: { id: true, totalAmount: true },
        });

        // 4. Finalize to SENT — posts AR revenue + per-line COGS. Imported items
        // may carry 0 stock, so negative stock is allowed for this finalize.
        await tx.salesInvoice.update({
          where: { id: invoice.id },
          data: { status: 'SENT' },
        });
        await postInvoiceSend(tx, orgId, invoice.id, { allowNegativeStock: true });

        // 5. Settlement receipt — record the marketplace payout against the
        // invoice and mark it PAID. Uses the batch-resolved settlement GL account.
        const invoiceTotal = invoice.totalAmount;
        if (recordPayment && conn.holdingAccountId && invoiceTotal.gt(0)) {
          await createMarketplaceReceipt(tx, {
            orgId, connectionId: conn.id, invoiceId: invoice.id, orderNo: order.orderNo,
            customerId, date: issueDate, total: invoiceTotal, depositAccountId: settlementGlAccountId,
          });
        }

        return 'created';
      });

      if (outcome === 'created') result.created += 1;
      else if (outcome === 'logistics_updated') result.logisticsUpdated += 1;
      else result.skipped += 1;
      if (order.returns?.length && invoiceNumber) {
        result.returnsToRecord.push({ orderNo: order.orderNo, invoiceNumber, items: describeMarketplaceReturns(order.returns) });
      }
    } catch (error) {
      result.failed.push({
        orderNo: order.orderNo,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return result;
}
