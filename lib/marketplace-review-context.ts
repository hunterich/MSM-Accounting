import { shopeePaymentMode } from './marketplace-payment-mode';

/** Values that determine the shop and tax treatment shown in an import review. */
export function marketplaceReviewContext(
  connection: { platform: string; mappings: unknown; customerId: string | null; holdingAccountId: string | null; salesTypeId: string | null },
  organization: { taxEnabled: boolean; taxDefaultRate: unknown; taxInclusiveByDefault: boolean },
  taxInclusive: boolean,
): string {
  return JSON.stringify([connection.customerId, connection.holdingAccountId, connection.salesTypeId,
    taxInclusive, organization.taxEnabled, String(organization.taxDefaultRate), organization.taxInclusiveByDefault,
    shopeePaymentMode(connection.platform, connection.mappings)]);
}
