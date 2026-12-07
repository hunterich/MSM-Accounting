import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { ApiError, ok, requireAuth, logAuditTx } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { closeFiscalYear } from '@/lib/fiscal-year-close';
import { resolveFiscalYearStart } from '@/lib/fiscal-year-start';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

/**
 * Close a fiscal year: post the closing journal entry and record the close.
 *
 * Requires every month of the year to be closed first, which is what makes the
 * balances it rolls up final. Reversible via /fiscal-year/reopen.
 */
export const POST = withPermission({ module: 'SETTINGS', action: 'edit' }, async function POST(
  req: NextRequest,
) {
  const { orgId, userId } = requireAuth(req);
  const body = (await req.json().catch(() => ({}))) as { fiscalYearStart?: string };

  const fiscalYearStart = await resolveFiscalYearStart(prisma, orgId, body.fiscalYearStart);
  if (!fiscalYearStart) {
    throw new ApiError('Set the company fiscal year start before closing a year', 422);
  }

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      const closed = await closeFiscalYear(tx, orgId, fiscalYearStart, userId);
      await logAuditTx(tx, {
        orgId,
        actorId: userId,
        entityType: 'FiscalYearClose',
        entityId: closed.closingEntryId,
        action: 'CREATE',
        payload: {
          action: 'close-fiscal-year',
          fiscalYear: closed.range.label,
          entryNo: closed.entryNo,
          netIncome: closed.netIncome,
        },
      });
      return closed;
    });
  } catch (e) {
    // Two users hitting Close at once: both build a valid entry, one loses the
    // race on FiscalYearClose's unique key. Same pattern as the note-posting
    // routes — surface it as a conflict, not a 500.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new ApiError('This fiscal year was closed by someone else just now', 409);
    }
    // Close locks every month of the year; a posting that holds two of those
    // months in the opposite order can deadlock with it. PostgreSQL aborts one
    // side with nothing written — report a retryable conflict, not a 500.
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      (e.code === 'P2034' || (e.code === 'P2010' && e.meta?.code === '40P01'))
    ) {
      throw new ApiError('Another change to this year was in progress. Nothing was closed — try again.', 409);
    }
    throw e;
  }

  return ok({
    entryNo: result.entryNo,
    closingEntryId: result.closingEntryId,
    netIncome: result.netIncome,
    fiscalYear: result.range.label,
  }, 201);
});
