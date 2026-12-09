import type { MarketplaceImportPayload, MarketplaceImportResult } from '../hooks/useIntegrations';
import { MARKETPLACE_IMPORT_BATCH_SIZE } from '../../lib/marketplace-import-limits';

// Requests run sequentially so a lost response leaves at most one batch with
// an unknown outcome.

export class MarketplaceBatchError extends Error {
  constructor(public readonly confirmed: number, public readonly total: number, cause: unknown) {
    super(cause instanceof Error ? cause.message : 'The request failed.');
    this.name = 'MarketplaceBatchError';
  }
}

export async function importMarketplaceBatches(
  payload: MarketplaceImportPayload & { connectionId: string },
  send: (batch: MarketplaceImportPayload & { connectionId: string }) => Promise<MarketplaceImportResult>,
  onProgress: (confirmed: number, total: number) => void,
): Promise<MarketplaceImportResult> {
  const result: MarketplaceImportResult = { created: 0, logisticsUpdated: 0, skipped: 0, failed: [], returnsToRecord: [] };
  const total = payload.orders.length;
  onProgress(0, total);
  for (let offset = 0; offset < total; offset += MARKETPLACE_IMPORT_BATCH_SIZE) {
    const orders = payload.orders.slice(offset, offset + MARKETPLACE_IMPORT_BATCH_SIZE);
    let batch: MarketplaceImportResult;
    try {
      batch = await send({ ...payload, orders });
    } catch (error) {
      throw new MarketplaceBatchError(offset, total, error);
    }
    result.created += batch.created;
    result.logisticsUpdated += batch.logisticsUpdated;
    result.skipped += batch.skipped;
    result.failed.push(...batch.failed);
    result.returnsToRecord!.push(...(batch.returnsToRecord ?? []));
    onProgress(offset + orders.length, total);
  }
  return result;
}
