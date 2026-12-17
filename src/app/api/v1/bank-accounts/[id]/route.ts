import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ok, err, softDelete, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { readScope } from '@/lib/authz-read-scopes';
import { updateBankAccountInputSchema } from '@/types/api';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission(readScope('bankAccounts'), async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  const account = await prisma.bankAccount.findFirst({
    where: { id, organizationId: orgId },
    include: { _count: { select: { transactions: true } } },
  });
  if (!account) return err('Not found', 404);
  return ok(account);
});

export const PUT = withPermission({ module: 'BANKING', action: 'edit' }, async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  const body = await req.json();
  const parsed = updateBankAccountInputSchema.safeParse(body);
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid bank account payload', 400);
  const account = await prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.update({
      where: { id, organizationId: orgId },
      data: { ...parsed.data, updatedAt: new Date() },
    });
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'BankAccount', entityId: id, action: 'UPDATE', payload: { name: account.name } });
    return account;
  });
  return ok(account);
});

export const DELETE = withPermission({ module: 'BANKING', action: 'delete' }, async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  const deleted = await prisma.$transaction(async (tx) => {
    const removed = await softDelete(
      tx.bankAccount,
      { id, organizationId: orgId, isActive: true },
      { isActive: false, updatedAt: new Date() },
    );
    if (removed) {
      await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'BankAccount', entityId: id, action: 'DELETE', payload: null });
    }
    return removed;
  });
  if (!deleted) return err('Not found', 404);
  return ok({ deleted: true });
});
