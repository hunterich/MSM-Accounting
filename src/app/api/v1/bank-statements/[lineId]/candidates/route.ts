import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { requireOrg, ok, err } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { bankCashJournal, signedBankCashAmount } from '@/lib/bank-amounts';
import { BANK_MATCH_WINDOW_MS } from '@/lib/bank-statement-match';
import { corsPreflightResponse } from '@/lib/cors';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const OPTIONS = async () => corsPreflightResponse();

const BATCH = 50;
const PAGE_SIZE = 25;
const MAX_BATCHES = 4;

export const GET = withPermission({ module: 'BANKING', action: 'view' }, async function GET(
  req: NextRequest, ctx: { params: Promise<{ lineId: string }> },
) {
  const orgId = requireOrg(req);
  const { lineId } = await ctx.params;
  const line = await prisma.bankStatementLine.findFirst({
    where: { id: lineId, statement: { organizationId: orgId } },
    select: { date: true, amount: true, matchStatus: true, matchedTxId: true, statement: { select: { bankAccountId: true } } },
  });
  if (!line) return err('Statement line not found', 404);
  if (line.matchStatus !== 'UNMATCHED' || line.matchedTxId) return err('Statement line is already matched', 409);

  const params = new URL(req.url).searchParams;
  const search = params.get('search')?.trim().slice(0, 160);
  const onDate = params.get('date');
  const date = onDate ? new Date(onDate + 'T00:00:00.000Z') : null;
  if (date && (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== onDate)) {
    return err('Use a valid transaction date (YYYY-MM-DD)', 400);
  }
  const cursorId = params.get('after');
  const accountId = line.statement.bankAccountId;
  // The signed cash comparison below is authoritative. This pre-filter uses
  // all three sources that recordedBankCashAmount can read, reducing the scan
  // without introducing a separate formula for posted cash or tax.
  const abs = line.amount.abs();
  const signedType = line.amount.isPositive() ? 'INCOME' : 'EXPENSE';
  const relatedAccount: Prisma.BankTransactionWhereInput = {
    OR: [
      { bankAccountId: accountId, type: signedType, status: 'UNMATCHED' },
      {
        type: 'TRANSFER',
        ...(line.amount.isPositive() ? { toBankAccountId: accountId } : { bankAccountId: accountId }),
        date: { gte: new Date(+line.date - BANK_MATCH_WINDOW_MS), lte: new Date(+line.date + BANK_MATCH_WINDOW_MS) },
      },
    ],
  };
  const literalSearch = search?.replace(/[\\%_]/g, '\\$&');
  const clauses: Prisma.BankTransactionWhereInput[] = [
    relatedAccount,
    { OR: [
      { cashAmount: abs },
      { cashAmount: null, journalEntry: { is: { totalDebit: abs } } },
      { cashAmount: null, journalEntryId: null, amount: { in: [abs, abs.negated()] } },
    ] },
  ];
  if (literalSearch) clauses.push({ OR: [
    { number: { contains: literalSearch, mode: 'insensitive' } },
    { description: { contains: literalSearch, mode: 'insensitive' } },
    { reference: { contains: literalSearch, mode: 'insensitive' } },
  ] });
  if (date) clauses.push({ date: { gte: date, lt: new Date(+date + 86400000) } });
  const where = { organizationId: orgId, AND: clauses };
  // Never allow a client-supplied cursor to refer to another company/account.
  const foundCursor = cursorId && await prisma.bankTransaction.findFirst({
    where: { ...where, id: cursorId }, select: { id: true, date: true },
  });
  if (cursorId && !foundCursor) return err('Search results changed. Start again from the first page.', 400);
  let after = foundCursor || null;
  const data: { id: string; reference: string | null; number: string | null; date: Date; description: string; amount: string }[] = [];

  for (let n = 0; n < MAX_BATCHES; n++) {
    const rows = await prisma.bankTransaction.findMany({
      where: {
        ...where,
        ...(after ? { OR: [{ date: { lt: after.date } }, { date: after.date, id: { lt: after.id } }] } : {}),
      },
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      take: BATCH + 1,
      include: { journalEntry: bankCashJournal },
    });
    const batch = rows.slice(0, BATCH);
    const transfers = batch.filter(tx => tx.type === 'TRANSFER');
    const links = transfers.length ? await prisma.bankStatementLine.findMany({
      where: { matchStatus: 'MATCHED', matchedTxId: { in: transfers.map(tx => tx.id) }, statement: { organizationId: orgId } },
      select: { matchedTxId: true, statement: { select: { bankAccountId: true } } },
    }) : [];
    const matchedTransferIds = new Set(links.map(link => link.matchedTxId));
    const usedOnAccount = new Set(links.filter(link => link.statement.bankAccountId === accountId).map(link => link.matchedTxId));
    for (const [index, tx] of batch.entries()) {
      after = { id: tx.id, date: tx.date };
      if (tx.type === 'TRANSFER' && (!tx.toBankAccountId || tx.toBankAccountId === tx.bankAccountId
        || usedOnAccount.has(tx.id) || (tx.status === 'MATCHED' && !matchedTransferIds.has(tx.id)))) continue;
      const amount = signedBankCashAmount(tx, accountId);
      if (!amount?.eq(line.amount)) continue;
      data.push({ id: tx.id, reference: tx.reference, number: tx.number, date: tx.date, description: tx.description, amount: amount.toFixed(2) });
      if (data.length === PAGE_SIZE) return ok({ data, nextCursor: index + 1 < rows.length ? after.id : null });
    }
    if (rows.length <= BATCH) return ok({ data, nextCursor: null });
  }
  return ok({ data, nextCursor: after?.id ?? null });
});
