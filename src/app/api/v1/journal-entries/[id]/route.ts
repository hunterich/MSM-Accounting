import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ok, err, ApiError, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { assertPeriodOpen } from '@/lib/period-guard';
import { assertNoDirectControlPosting } from '@/lib/control-account-guard';
import { createJournalEntryInputSchema } from '@/types/api';
import { syncAccountPostingFlags } from '@/lib/account-postings';
import { canOverrideTransactionDate } from '@/lib/authz';
import { toAccountingDate } from '@/lib/accounting-date';
import { normalizeJournalAmounts } from '@/lib/journal-amounts';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'GL_JOURNAL', action: 'view' }, async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  const entry = await prisma.journalEntry.findFirst({
    where: { id, organizationId: orgId },
    include: {
      lines: { include: { account: { select: { code: true, name: true } } } },
    },
  });
  if (!entry) return err('Not found', 404);
  return ok(entry);
});

export const PUT = withPermission({ module: 'GL_JOURNAL', action: 'edit' }, async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;

  // SETTINGS/edit doubles as the right to post outside the transaction-date
  // window: it is the right that edits the window, so it cannot be withheld here.
  const dateOverride = { overrideDateRestriction: await canOverrideTransactionDate(req) };
  const body = await req.json();
  // Only allow editing DRAFT entries — scope check to org
  const existing = await prisma.journalEntry.findFirst({
    where: { id, organizationId: orgId },
    include: { lines: { select: { accountId: true } } },
  });
  if (!existing) return err('Not found', 404);
  if (existing.status !== 'DRAFT') return err('Only DRAFT entries can be edited', 400);

  const parsedPayload = createJournalEntryInputSchema.safeParse({
    ...body,
    organizationId: orgId,
  });
  if (!parsedPayload.success) {
    return err(parsedPayload.error.issues[0]?.message || 'Invalid journal entry payload', 400);
  }

  const payload = parsedPayload.data;
  const { lines, totalDebit, totalCredit } = normalizeJournalAmounts(payload.lines.map((line, index) => ({
    accountId: line.accountId,
    description: line.description || null,
    debit: line.debit,
    credit: line.credit,
    lineNo: index + 1,
  })));
  if (totalDebit.lte(0) || totalCredit.lte(0)) {
    return err('Journal totals must be greater than zero', 422);
  }
  if (!totalDebit.eq(totalCredit)) {
    return err(`Unbalanced journal entry. totalDebit=${totalDebit.toString()} totalCredit=${totalCredit.toString()}`, 422);
  }

  const accountIds = Array.from(new Set(lines.map((line) => line.accountId)));
  const accounts = await prisma.account.findMany({
    where: {
      organizationId: orgId,
      id: { in: accountIds },
      isPostable: true,
      isActive: true,
    },
    select: { id: true },
  });
  if (accounts.length !== accountIds.length) {
    return err('One or more journal line accounts are invalid/inactive', 404);
  }

  const touchedAccountIds = Array.from(new Set([
    ...existing.lines.map((line) => line.accountId),
    ...accountIds,
  ]));

  const newDate = toAccountingDate(new Date(payload.date));

  const updated = await prisma.$transaction(async (tx) => {
    await assertNoDirectControlPosting(tx, orgId, accountIds);
    // A supplied periodId must contain the entry date, and a transition to
    // POSTED must not write into a closed/locked period (resolved by date).
    if (payload.periodId) {
      const period = await tx.accountingPeriod.findFirst({
        where: { id: payload.periodId, organizationId: orgId },
        select: { status: true, isLocked: true, startDate: true, endDate: true },
      });
      if (!period) {
        throw new ApiError('Accounting period not found', 404);
      }
      if (newDate < period.startDate || newDate > period.endDate) {
        throw new ApiError('Accounting period does not match the entry date', 422);
      }
      if (period.status === 'CLOSED' || period.isLocked) {
        throw new ApiError('Accounting period is closed/locked', 422);
      }
    }
    if (payload.status === 'POSTED') {
      await assertPeriodOpen(tx, orgId, newDate, dateOverride);
    }

    await tx.journalEntry.update({
      where: { id, organizationId: orgId },
      data: {
        date: newDate,
        memo: payload.memo,
        source: payload.source,
        status: payload.status,
        periodId: payload.periodId || null,
        totalDebit,
        totalCredit,
        postedAt: payload.status === 'POSTED' ? new Date() : null,
        updatedAt: new Date(),
      },
    });
    await tx.journalLine.deleteMany({ where: { entryId: id } });
    await tx.journalLine.createMany({
      data: lines.map((line) => ({
        ...line,
        entryId: id,
      })),
    });
    await syncAccountPostingFlags(tx, orgId, touchedAccountIds);
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'JournalEntry', entityId: id, action: 'UPDATE', payload: body });
    return tx.journalEntry.findFirst({
      where: { id, organizationId: orgId },
      include: { lines: { include: { account: { select: { code: true, name: true } } } } },
    });
  });
  return ok(updated);
});

export const DELETE = withPermission({ module: 'GL_JOURNAL', action: 'delete' }, async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  const existing = await prisma.journalEntry.findFirst({
    where: { id, organizationId: orgId },
    include: { lines: { select: { accountId: true } } },
  });
  if (!existing) return err('Not found', 404);
  if (existing.status !== 'DRAFT') return err('Only DRAFT entries can be deleted', 400);
  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.delete({ where: { id, organizationId: orgId } });
    await syncAccountPostingFlags(tx, orgId, existing.lines.map((line) => line.accountId));
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'JournalEntry', entityId: id, action: 'DELETE', payload: null });
  });
  return ok({ deleted: true });
});
