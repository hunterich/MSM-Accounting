import { describe, expect, it, vi } from 'vitest';
import { previewMarketplaceBatches } from '../marketplacePreviewBatches';
import type { MarketplaceImportPreviewPayload, MarketplaceImportPreviewResult } from '../../hooks/useIntegrations';

type Request = MarketplaceImportPreviewPayload & { connectionId: string };
const orders = Array.from({ length: 101 }, (_, i) => ({ orderNo: `order-${i}`, issueDate: '2026-06-03',
  sourceTotal: '0.10', missingDate: false, lines: [] }));
const request: Request = { connectionId: 'shop', options: { recordPayment: false }, orders };
function response(batch: Request, context = 'same'): MarketplaceImportPreviewResult {
  return { reviewContext: context, create: batch.orders.length, logisticsUpdates: 0, alreadyImported: 0, blocked: 0,
    amountDifferences: 0, sourceTotal: batch.orders.length / 10, invoiceTotal: batch.orders.length / 10, taxAmount: 0,
    paymentAccountMissing: false, setupErrors: [], orders: batch.orders.map(o => ({ orderNo: o.orderNo.trim(),
      status: 'create', sourceTotal: 0.1, invoiceTotal: 0.1, taxAmount: 0, difference: 0 })) };
}

describe('marketplace review batches', () => {
  it('preserves file order, duplicate blocking across batches and exact totals', async () => {
    const withDuplicate = { ...request, orders: [...orders, { ...orders[0], orderNo: ' order-0 ' }] };
    const send = vi.fn(async (batch: Request) => response(batch));
    const result = await previewMarketplaceBatches(withDuplicate, send);
    expect(send.mock.calls.map(([batch]) => batch.orders.length)).toEqual([100, 1]);
    expect(result).toMatchObject({ create: 101, blocked: 1, sourceTotal: 10.1, invoiceTotal: 10.1 });
    expect(result.orders).toHaveLength(102);
    expect(result.orders[101]).toMatchObject({ orderNo: 'order-0', status: 'blocked', reason: expect.stringContaining('more than once') });
  });

  it('refuses to combine reviews made with different shop or tax settings', async () => {
    const send = vi.fn(async (batch: Request) => response(batch, batch.orders.length === 100 ? 'before' : 'after'));
    await expect(previewMarketplaceBatches(request, send)).rejects.toThrow('settings changed');
  });

  it('does not send more requests when a review is superseded', async () => {
    let active = true;
    const send = vi.fn(async (batch: Request) => { active = false; return response(batch); });
    await expect(previewMarketplaceBatches(request, send, () => active)).rejects.toThrow('cancelled');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
