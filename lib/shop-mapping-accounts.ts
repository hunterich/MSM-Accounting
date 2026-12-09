import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api-utils';
import type { ShopMappings } from '@/types/api';

/** Every GL account a shop's settlement mapping names, group and fee-line accounts alike. */
export function mappedAccountIds(mapping: ShopMappings): string[] {
  const groups = [mapping.fees, mapping.shipping, mapping.others, mapping.tax]
    .flatMap((group) => Object.entries(group ?? {})
      .filter(([key, value]) => key.endsWith('AccountId') && typeof value === 'string' && value.length > 0)
      .map(([, value]) => value as string));
  const lines = Object.values(mapping.feeLines ?? {}).filter((value): value is string => typeof value === 'string' && value.length > 0);
  return [...new Set([...groups, ...lines])];
}

/** Reject foreign, inactive or non-postable GL mappings on the server. */
export async function assertMappedAccounts(orgId: string, mapping: ShopMappings | undefined): Promise<void> {
  if (!mapping) return;
  const ids = mappedAccountIds(mapping);
  if (!ids.length) return;
  const accounts = await prisma.account.findMany({ where: { id: { in: ids }, organizationId: orgId, isActive: true, isPostable: true }, select: { id: true } });
  if (accounts.length !== ids.length) throw new ApiError('A mapped account is unavailable or does not belong to this company.', 400);
}
