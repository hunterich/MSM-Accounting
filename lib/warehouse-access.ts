import type { Prisma } from '@prisma/client';
import { ApiError } from './api-utils';
import { normalizeFeatures } from './organization/settings-config';

export async function requireMultipleWarehouses(db: Pick<Prisma.TransactionClient, 'organization'>, organizationId: string) {
  const organization = await db.organization.findUnique({ where: { id: organizationId }, select: { features: true } });
  if (!normalizeFeatures(organization?.features).multiWarehouse) {
    throw new ApiError('Enable Multiple Warehouses in Settings → Features first.', 403);
  }
}
