import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { requireOrg, err, ok, listResponse, parsePaginationParams, validateForeignKey, logAuditTx, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { bankTransactionInputSchema } from '@/types/api';
import { postBankTransactionIfNeeded } from '@/lib/bank-transaction-posting';
import { bankCashJournal, recordedBankCashAmount } from '@/lib/bank-amounts';
import { roundMoneyDecimal } from '@/lib/money-decimal';

const BANK_TRANSACTION_SORTS: Record<string, (d: SortDirection) => Prisma.BankTransactionOrderByWithRelationInput> = {
  date: (d: SortDirection) => ({ date: d }),
};

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'BANKING', action: 'view' }, async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 50, maxLimit: 100 });
  const bankAccountId = searchParams.get('bankAccountId');
  const type = searchParams.get('type');
  const where: any = { organizationId: orgId };
  if (bankAccountId) {
    if (searchParams.get('includeTransfersToAccount') === 'true') {
      where.AND = [{ OR: [{ bankAccountId }, { type: 'TRANSFER', toBankAccountId: bankAccountId }] }];
    } else where.bankAccountId = bankAccountId;
  }
  if (type) where.type = type;
  const search = searchParams.get('search');
  const status = searchParams.get('status');
  if (status) where.status = status;
  if (search) where.OR = ['number', 'description', 'reference'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } }));
  const dateFrom = searchParams.get('dateFrom');
  const dateTo = searchParams.get('dateTo');
  if (dateFrom || dateTo) where.date = {
    ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
    ...(dateTo ? { lt: new Date(new Date(dateTo).getTime() + 86400000) } : {}),
  };
  const [data, total] = await Promise.all([
    prisma.bankTransaction.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: parseSortParams(searchParams, BANK_TRANSACTION_SORTS, [{ date: 'desc' }, { id: 'desc' }]),
      include: { bankAccount: { select: { id: true, name: true } }, journalEntry: bankCashJournal },
    }),
    prisma.bankTransaction.count({ where }),
  ]);
  return listResponse(data.map(({ journalEntry, ...txn }) => ({
    ...txn, cashAmount: recordedBankCashAmount({ ...txn, journalEntry }),
  })), total, page, limit);
});

export const POST = withPermission({ module: 'BANKING', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);
  const body = await req.json();
  const parsed = bankTransactionInputSchema.safeParse({
    ...body,
    organizationId: orgId,
  });
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid bank transaction payload', 400);
  const { bankAccountId, type, amount, date, ...rest } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    await validateForeignKey(tx.bankAccount, { id: bankAccountId, organizationId: orgId, isActive: true }, 'Bank account not found in organization');
    if (rest.toBankAccountId) {
      await validateForeignKey(tx.bankAccount, { id: rest.toBankAccountId, organizationId: orgId, isActive: true }, 'Destination bank account not found in organization');
    }
    const txn = await tx.bankTransaction.create({
      data: { ...rest, bankAccountId, type, amount: roundMoneyDecimal(amount),
        taxRate: roundMoneyDecimal(rest.taxRate), date: new Date(date), organizationId: orgId },
      include: { bankAccount: { select: { id: true, name: true } } },
    });
    // Post the GL entry for the transaction (EXPENSE / INCOME / TRANSFER) and get
    // back the cached-balance movements — source for expense/income, both source
    // and destination for a transfer — so the denormalised `currentBalance`
    // stays in lockstep with the ledger.
    const posting = await postBankTransactionIfNeeded(tx, orgId, txn.id);
    for (const move of posting.moves) {
      if (!move.delta.isZero()) {
        await tx.bankAccount.update({
          where: { id: move.bankAccountId },
          data: { currentBalance: { increment: move.delta } },
        });
      }
    }
    const saved = { ...txn, cashAmount: posting.cashAmount, journalEntryId: posting.journalEntryId };
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'BankTransaction', entityId: saved.id, action: 'CREATE', payload: { bankAccountId, type, amount } });
    return saved;
  });

  return ok(result, 201);
});
