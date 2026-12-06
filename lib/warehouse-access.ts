import type { Prisma } from '@prisma/client';
import { ApiError } from './api-utils';
import { normalizeFeatures } from './organization/settings-config';

export async function multipleWarehousesEnabled(db: Pick<Prisma.TransactionClient, 'organization'>, organizationId: string) {
  const organization = await db.organization.findUnique({ where: { id: organizationId }, select: { features: true } });
  return normalizeFeatures(organization?.features).multiWarehouse;
}

export async function requireMultipleWarehouses(db: Pick<Prisma.TransactionClient, 'organization'>, organizationId: string) {
  if (!await multipleWarehousesEnabled(db, organizationId)) {
    throw new ApiError('Enable Multiple Warehouses in Settings → Features first.', 403);
  }
}

export async function requireWarehouse(
  db: Pick<Prisma.TransactionClient, 'warehouse'>,
  organizationId: string,
  warehouseId: string,
) {
  const warehouse = await db.warehouse.findFirst({
    where: { id: warehouseId, organizationId },
    select: { id: true },
  });
  if (!warehouse) throw new ApiError('Warehouse not found in organization.', 422);
}
