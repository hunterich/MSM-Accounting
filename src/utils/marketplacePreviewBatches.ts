import { MoneyDecimal, roundMoneyDecimal } from '../../lib/money-decimal';
import { MARKETPLACE_PREVIEW_BATCH_SIZE } from '../../lib/marketplace-import-limits';
import type { MarketplaceImportPreviewPayload, MarketplaceImportPreviewResult } from '../hooks/useIntegrations';

type Request = MarketplaceImportPreviewPayload & { connectionId: string };
type Row = MarketplaceImportPreviewResult['orders'][number];

/** Keep file-wide duplicate handling and order while bounding each review request. */
export async function previewMarketplaceBatches(
  request: Request,
  send: (batch: Request) => Promise<MarketplaceImportPreviewResult>,
  isActive: () => boolean = () => true,
): Promise<MarketplaceImportPreviewResult> {
  const seen = new Set<string>();
  const unique: Request['orders'] = [];
  const positions: Array<number | Row> = request.orders.map(order => {
    const orderNo = order.orderNo.trim();
    if (seen.has(orderNo)) return {
      orderNo, status: 'blocked', reason: 'Order number occurs more than once in this file',
      sourceTotal: roundMoneyDecimal(order.sourceTotal).toNumber(), invoiceTotal: null, taxAmount: null, difference: null,
    };
    seen.add(orderNo);
    unique.push(order);
    return unique.length - 1;
  });
  const rows: Row[] = [];
  let merged: MarketplaceImportPreviewResult | undefined;
  let sourceTotal = new MoneyDecimal(0), invoiceTotal = new MoneyDecimal(0), taxAmount = new MoneyDecimal(0);
  for (let offset = 0; offset < unique.length; offset += MARKETPLACE_PREVIEW_BATCH_SIZE) {
    if (!isActive()) throw new Error('Review cancelled');
    const orders = unique.slice(offset, offset + MARKETPLACE_PREVIEW_BATCH_SIZE);
    const batch = await send({ ...request, orders });
    if (!isActive()) throw new Error('Review cancelled');
    if (batch.orders.length !== orders.length || batch.orders.some((row, index) => row.orderNo !== orders[index].orderNo.trim())) {
      throw new Error('The server returned an incomplete or mismatched review. Try again.');
    }
    if (merged && merged.reviewContext !== batch.reviewContext) {
      throw new Error('Shop or tax settings changed during the review. Review the import again.');
    }
    if (!merged) merged = { ...batch, orders: [], create: 0, logisticsUpdates: 0, alreadyImported: 0, blocked: 0, amountDifferences: 0 };
    merged.create += batch.create;
    merged.logisticsUpdates += batch.logisticsUpdates;
    merged.alreadyImported += batch.alreadyImported;
    merged.blocked += batch.blocked;
    merged.amountDifferences += batch.amountDifferences;
    sourceTotal = sourceTotal.plus(batch.sourceTotal);
    invoiceTotal = invoiceTotal.plus(batch.invoiceTotal);
    taxAmount = taxAmount.plus(batch.taxAmount);
    rows.push(...batch.orders);
  }
  if (!merged) throw new Error('No orders to review.');
  merged.orders = positions.map(position => typeof position === 'number' ? rows[position] : position);
  merged.blocked += positions.filter(position => typeof position !== 'number').length;
  merged.sourceTotal = sourceTotal.toNumber();
  merged.invoiceTotal = invoiceTotal.toNumber();
  merged.taxAmount = taxAmount.toNumber();
  return merged;
}
