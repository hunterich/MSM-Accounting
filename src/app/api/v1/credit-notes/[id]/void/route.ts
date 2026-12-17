// POST /api/v1/credit-notes/[id]/void
// Reverses an applied credit note's journal entry and marks it VOID.
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ok, requireOrg, withHandler, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { voidCreditNote } from '@/lib/note-void';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const POST = withPermission({ module: 'AR_CREDITS', action: 'delete' }, async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const orgId = requireOrg(req);
  const date = new Date();

  const note = await prisma.$transaction(async (tx) => {
    await voidCreditNote(tx, orgId, id, { date });
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'CreditNote', entityId: id, action: 'VOID', payload: null });
    return tx.creditNote.findFirst({
      where: { id, organizationId: orgId },
      include: { customer: { select: { id: true, name: true, code: true } } },
    });
  });

  return ok(note);
});
