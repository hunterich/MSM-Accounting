import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ok, err, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { createPosSaleSchema } from '@/types/api';
import { postPosSale } from '@/lib/pos/sale-posting';

export const POST = withPermission({ module: 'POS_RETAIL', action: 'create' }, async (req: NextRequest) => {
  const orgId = req.headers.get('x-org-id');
  const userId = req.headers.get('x-user-id');
  if (!orgId || !userId) return err('Unauthenticated', 401);
  const parsed = createPosSaleSchema.safeParse(await req.json());
  if (!parsed.success) return err(parsed.error.issues[0]?.message ?? 'Invalid sale payload', 400);

  const result = await prisma.$transaction(async (tx) => {
    const sale = await postPosSale(tx, orgId, {
      clientSaleId: parsed.data.clientSaleId,
      registerId: parsed.data.registerId,
      shiftId: parsed.data.shiftId,
      salesTypeId: parsed.data.salesTypeId,
      cashierId: userId,
      warehouseId: null,
      lines: parsed.data.lines,
      tenders: parsed.data.tenders,
      date: new Date(),
    });
    // A retry of an already-posted clientSaleId returns the original sale;
    // the audit trail is append-only, so only the first post is recorded.
    if (sale.replayed) return sale;
    await logAuditTx(tx, {
      orgId,
      actorId: userId,
      entityType: 'PosSale',
      entityId: sale.posSaleId,
      action: 'CREATE',
      payload: { clientSaleId: parsed.data.clientSaleId, total: sale.totalAmount },
    });
    return sale;
  });

  const { replayed: _replayed, ...body } = result;
  return ok(body, 201);
});
