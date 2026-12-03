import type { NextRequest } from 'next/server';
import { err, logAuditTx, ok, requireAuth } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { corsPreflightResponse } from '@/lib/cors';
import { prisma } from '@/lib/prisma';
import { supplierPriceValues } from '@/lib/supplier-prices';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const PUT = withPermission({ module: 'AP_VENDORS', action: 'edit' }, async (
  req: NextRequest, { params }: { params: Promise<{ id: string }> },
) => {
  const { orgId: organizationId, userId } = requireAuth(req);
  const { id } = await params;
  const parsed = supplierPriceValues.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return err(parsed.error.issues[0].message, 400);
  const { price, notes } = parsed.data;
  const data = { price, notes: notes === undefined ? undefined : notes || null };

  const updated = await prisma.$transaction(async (tx) => {
    const { count } = await tx.supplierPrice.updateMany({ where: { id, organizationId }, data });
    if (!count) return false;
    await logAuditTx(tx, {
      orgId: organizationId, actorId: userId, entityType: 'SupplierPrice', entityId: id, action: 'UPDATE', payload: data,
    });
    return true;
  });
  return updated ? ok({ id }) : err('Supplier price not found.', 404);
});
