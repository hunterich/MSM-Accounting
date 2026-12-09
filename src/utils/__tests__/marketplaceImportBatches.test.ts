import { describe, expect, it, vi } from 'vitest';
import { importMarketplaceBatches, MarketplaceBatchError } from '../marketplaceImportBatches';
import type { MarketplaceImportPayload, MarketplaceImportResult } from '../../hooks/useIntegrations';

const order = (i: number): MarketplaceImportPayload['orders'][number] => ({
  orderNo: `order-${i}`, issueDate: '2026-06-03', lines: [],
});
const payload = { connectionId: 'shop', options: { recordPayment: true }, orders: Array.from({ length: 105 }, (_, i) => order(i)) };
const response = (created: number): MarketplaceImportResult => ({ created, logisticsUpdated: 0, skipped: 0, failed: [], returnsToRecord: [] });

describe('marketplace posting batches', () => {
  it('sends batches in order and aggregates results and acknowledged progress', async () => {
    const send = vi.fn(async (batch: typeof payload) => response(batch.orders.length));
    const progress = vi.fn();
    expect(await importMarketplaceBatches(payload, send, progress)).toEqual(response(105));
    expect(send.mock.calls.map(([batch]) => batch.orders.map(o => o.orderNo))).toEqual([
      payload.orders.slice(0, 50).map(o => o.orderNo),
      payload.orders.slice(50, 100).map(o => o.orderNo),
      payload.orders.slice(100).map(o => o.orderNo),
    ]);
    expect(progress.mock.calls).toEqual([[0, 105], [50, 105], [100, 105], [105, 105]]);
  });

  it('stops after a lost response without retrying or claiming that batch completed', async () => {
    const send = vi.fn().mockResolvedValueOnce(response(50)).mockRejectedValueOnce(new Error('connection lost'));
    const progress = vi.fn();
    const error = await importMarketplaceBatches(payload, send, progress).catch(e => e);
    expect(error).toBeInstanceOf(MarketplaceBatchError);
    expect(error).toMatchObject({ confirmed: 50, total: 105, message: 'connection lost' });
    expect(send).toHaveBeenCalledTimes(2);
    expect(progress.mock.calls).toEqual([[0, 105], [50, 105]]);
  });

  it('preserves per-order failures and counts from every response', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce({ created: 47, logisticsUpdated: 1, skipped: 1, failed: [{ orderNo: 'order-0', reason: 'blocked' }] })
      .mockResolvedValueOnce({ created: 49, logisticsUpdated: 0, skipped: 1, failed: [],
        returnsToRecord: [{ orderNo: 'order-60', invoiceNumber: 'INV-0060', items: '211F ×1 (Permintaan Disetujui)' }] })
      .mockResolvedValueOnce(response(5));
    expect(await importMarketplaceBatches(payload, send, () => {})).toEqual({
      created: 101, logisticsUpdated: 1, skipped: 2, failed: [{ orderNo: 'order-0', reason: 'blocked' }],
      returnsToRecord: [{ orderNo: 'order-60', invoiceNumber: 'INV-0060', items: '211F ×1 (Permintaan Disetujui)' }],
    });
  });
});
