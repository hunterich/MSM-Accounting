import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { requireOrg, ok, err, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { readScope } from '@/lib/authz-read-scopes';
import { createBankAccountInputSchema } from '@/types/api';
import { postBankOpeningBalance } from '@/lib/bank-transaction-posting';
import { toAccountingDate } from '@/lib/accounting-date';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission(readScope('bankAccounts'), async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams } = new URL(req.url);
  const isActive = searchParams.get('isActive');
  const data = await prisma.bankAccount.findMany({
    where: { organizationId: orgId, isActive: isActive ? isActive === 'true' : true },
    orderBy: { name: 'asc' },
    include: { _count: { select: { transactions: true } } },
  });
  return ok(data);
});

export const POST = withPermission({ module: 'BANKING', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);
  const body = await req.json();
  const parsed = createBankAccountInputSchema.safeParse(body);
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid bank account payload', 400);
  const { openingBalance, ...rest } = parsed.data;
  const account = await prisma.$transaction(async (tx) => {
    const created = await tx.bankAccount.create({
      data: {
        ...rest,
        openingBalance,
        currentBalance: openingBalance,
        organizationId: orgId,
      },
    });
    // Onboard the opening balance to the GL (Dr Bank / Cr Opening Balance Equity)
    // so the bank GL account reflects it — the cached currentBalance above and
    // the ledger stay in lockstep. No-op for a zero opening balance.
    await postBankOpeningBalance(tx, orgId, created.id, openingBalance, toAccountingDate());
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'BankAccount', entityId: created.id, action: 'CREATE', payload: { name: created.name } });
    return created;
  });
  return ok(account, 201);
});
