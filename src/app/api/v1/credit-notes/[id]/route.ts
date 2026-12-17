import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse, withCors } from '@/lib/cors';
import { logAuditTx, validateForeignKey, unexpectedErrorResponse } from '@/lib/api-utils';
import { withPermission, canOverrideTransactionDate } from '@/lib/authz';
import { roundMoneyDecimal } from '@/lib/money-decimal';
import { updateCreditNoteInputSchema } from '@/types/api';
import { postCreditNoteOnApply } from '@/lib/credit-note-posting';
import { routeForApproval } from '@/lib/approval/engine';
import { lockEligibleNoteReturn } from '@/lib/note-return-eligibility';
import { validateNoteRefundAccount } from '@/lib/note-refund-account';

export const runtime = 'nodejs';

// Field allow-list for status-only PUT calls. If a body has only these fields,
// it's treated as a lifecycle transition (allowed on a posted note); any other
// fields make it an edit and require the note to still be DRAFT.
const STATUS_ONLY_FIELDS = new Set(['status']);

function isPosted(prior: { status: string; journalEntryId?: string | null; postedAt?: Date | null }): boolean {
  return prior.status === 'APPLIED' || Boolean(prior.journalEntryId || prior.postedAt);
}

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AR_CREDITS', action: 'view' }, async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  try {
    const cn = await prisma.creditNote.findFirst({
      where: { id, organizationId: orgId },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        salesReturn: true,
        sourceInvoice: { select: { id: true, number: true } },
      },
    });
    if (!cn) return withCors(NextResponse.json({ error: 'Not found' }, { status: 404 }));
    return withCors(NextResponse.json(cn));
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
});

// PUT handles edits and the status lifecycle:
//   - DRAFT → APPLIED books a journal entry (DR Sales-Return / CR AR) and
//     stamps `journalEntryId` + `postedAt` on the note as the idempotency
//     token. The helper short-circuits if the token is already set.
//   - Any `* → DRAFT` once the note has left DRAFT is rejected (422). This
//     is the belt-and-suspenders complement to the DB-token check —
//     prevents the VOID → DRAFT → APPLIED path that would otherwise re-post.
//   - Edits to a posted note (any field beyond `status`) are rejected (422).
//     The recommended path is APPLIED → VOID, then create a replacement.
export const PUT = withPermission({ module: 'AR_CREDITS', action: 'edit' }, async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id');

  // SETTINGS/edit doubles as the right to post outside the transaction-date
  // window: it is the right that edits the window, so it cannot be withheld here.
  const dateOverride = { overrideDateRestriction: await canOverrideTransactionDate(req) };
  const userId = req.headers.get('x-user-id');
  if (!orgId || !userId) {
    return withCors(NextResponse.json({ error: 'Unauthenticated' }, { status: 401 }));
  }
  try {
    const body = await req.json();

    // Voiding a posted note must reverse its journal entry — that only happens
    // through the dedicated endpoint. A bare status flip here would leave the
    // posting entry live (the bug this guards against).
    if (String(body.status ?? '').toUpperCase() === 'VOID') {
      return withCors(
        NextResponse.json(
          { error: 'Void a posted credit note through POST /api/v1/credit-notes/:id/void' },
          { status: 422 },
        ),
      );
    }

    const parsed = updateCreditNoteInputSchema.safeParse(body);
    if (!parsed.success) {
      return withCors(NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid credit note payload' }, { status: 400 }));
    }
    const d = parsed.data;

    const cn = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CreditNote" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`;
      const prior = await tx.creditNote.findFirst({
        where: { id, organizationId: orgId },
        select: { id: true, amount: true, taxAmount: true, applyTax: true, status: true, journalEntryId: true, postedAt: true, customerId: true, sourceInvoiceId: true, salesReturnId: true },
      });
      if (!prior) {
        throw Object.assign(new Error('Not found'), { status: 404 });
      }

      const nextStatus = d.status;
      if (prior.salesReturnId && d.salesReturnId !== undefined && d.salesReturnId !== prior.salesReturnId && nextStatus !== undefined && nextStatus !== 'DRAFT') {
        throw Object.assign(new Error('Change the return link in a separate draft edit before submitting this note'), { status: 422 });
      }
      const isStatusOnly = Object.keys(d).every((k) => STATUS_ONLY_FIELDS.has(k));
      if (prior.status !== 'DRAFT' && (!isStatusOnly || (nextStatus !== undefined && nextStatus !== prior.status))) {
        throw Object.assign(new Error('Only draft credit notes can change; pending notes must finish approval and void notes are terminal'), { status: 422 });
      }

      if (isPosted(prior) && !isStatusOnly) {
        throw Object.assign(
          new Error('Cannot edit a posted credit note — void it and create a replacement'),
          { status: 422 },
        );
      }

      if (nextStatus === 'DRAFT' && prior.status !== 'DRAFT') {
        throw Object.assign(
          new Error('Cannot revert credit note to DRAFT once it has left DRAFT'),
          { status: 422 },
        );
      }

      // Reserve and validate the effective link before any invoice lock. This
      // also protects submission to approval, which posts no journal yet.
      if (prior.status === 'DRAFT' && nextStatus === 'APPLIED') {
        await lockEligibleNoteReturn(tx, 'credit', {
          id, amount: d.amount !== undefined ? roundMoneyDecimal(d.amount) : prior.amount,
          taxAmount: (d.applyTax ?? prior.applyTax) ? (d.taxAmount ?? prior.taxAmount) : 0,
          organizationId: orgId, partyId: d.customerId ?? prior.customerId,
          sourceId: d.sourceInvoiceId !== undefined ? d.sourceInvoiceId : prior.sourceInvoiceId,
          returnId: d.salesReturnId !== undefined ? d.salesReturnId : prior.salesReturnId,
        });
      }
      if (d.customerId) await validateForeignKey(tx.customer, { id: d.customerId, organizationId: orgId }, 'Customer not found in organization');
      if (d.sourceInvoiceId) {
        await tx.$queryRaw`SELECT "id" FROM "SalesInvoice" WHERE "id" = ${d.sourceInvoiceId} AND "organizationId" = ${orgId} FOR UPDATE`;
        await validateForeignKey(tx.salesInvoice, { id: d.sourceInvoiceId, organizationId: orgId }, 'Source invoice not found in organization');
      }
      if (d.salesReturnId) await validateForeignKey(tx.salesReturn, { id: d.salesReturnId, organizationId: orgId }, 'Sales return not found in organization');
      const updated = await tx.creditNote.update({
        where: { id, organizationId: orgId },
        data: {
          ...d,
          ...(d.amount !== undefined && { amount: roundMoneyDecimal(d.amount) }),
          ...((d.taxAmount !== undefined || d.applyTax === false) && { taxAmount: roundMoneyDecimal((d.applyTax ?? prior.applyTax) === false ? 0 : (d.taxAmount ?? 0)) }),
          ...(d.date !== undefined && { date: new Date(d.date) }),
          updatedAt: new Date(),
        },
      });

      await validateNoteRefundAccount(tx, orgId, updated.settlementType, updated.settlementAccountId, updated.arAccountId);
      if (d.salesReturnId !== undefined && d.salesReturnId !== prior.salesReturnId) {
        await logAuditTx(tx, { orgId, actorId: userId, entityType: 'CreditNote', entityId: id,
          action: 'UPDATE', payload: { returnLink: { before: prior.salesReturnId, after: d.salesReturnId } } });
      }
      // Auto-route the DRAFT → APPLIED finalize through the approval engine.
      // The update above may have already stamped status='APPLIED'; if approval
      // is required, hold the note at PENDING_APPROVAL and post NO GL.
      if (prior.status === 'DRAFT' && nextStatus === 'APPLIED') {
        const routed = await routeForApproval(tx, {
          orgId,
          userId,
          documentType: 'CREDIT_NOTE',
          documentId: id,
        });
        if (routed) {
          return tx.creditNote.update({
            where: { id, organizationId: orgId },
            data: { status: 'PENDING_APPROVAL', updatedAt: new Date() },
          });
        }
        await postCreditNoteOnApply(tx, id, dateOverride);
      }

      await logAuditTx(tx, { orgId, actorId: userId, entityType: 'CreditNote', entityId: id, action: 'UPDATE', payload: d });
      return updated;
    });

    return withCors(NextResponse.json(cn));
  } catch (error) {
    if ((error as { status?: number }).status === undefined) return unexpectedErrorResponse(error);
    const status = (error as { status?: number }).status ?? 500;
    const message = error instanceof Error ? error.message : 'Failed';
    return withCors(NextResponse.json({ error: message }, { status }));
  }
});

// DELETE only allows unposted drafts, under the same note lock as posting.
export const DELETE = withPermission({ module: 'AR_CREDITS', action: 'delete' }, async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const orgId = req.headers.get('x-org-id')!;
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "CreditNote" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`;
      const prior = await tx.creditNote.findFirst({ where: { id, organizationId: orgId } });
      if (!prior) throw Object.assign(new Error('Not found'), { status: 404 });
      if (prior.status !== 'DRAFT' || prior.journalEntryId || prior.postedAt) throw Object.assign(new Error('Only unposted draft credit notes can be deleted'), { status: 422 });
      await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'CreditNote', entityId: id,
        action: 'DELETE', payload: { number: prior.number, salesReturnId: prior.salesReturnId } });
      await tx.creditNote.delete({ where: { id, organizationId: orgId } });
    });
    return withCors(NextResponse.json({ deleted: true }));
  } catch (error) {
    if ((error as { status?: number }).status === undefined) return unexpectedErrorResponse(error);
    const message = error instanceof Error ? error.message : 'Failed';
    return withCors(NextResponse.json({ error: message }, { status: (error as { status?: number }).status ?? 500 }));
  }
});
