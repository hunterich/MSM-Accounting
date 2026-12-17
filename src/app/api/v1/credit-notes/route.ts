import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { err, listResponse, nextNumber, ok, parsePaginationParams, requireOrg, validateForeignKey, logAuditTx, parseSortParams, type SortDirection } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { roundMoneyDecimal } from '@/lib/money-decimal';
import { createCreditNoteInputSchema } from '@/types/api';
import { validateNoteRefundAccount } from '@/lib/note-refund-account';

const CREDIT_NOTE_SORTS: Record<string, (d: SortDirection) => Prisma.CreditNoteOrderByWithRelationInput> = {
  date: (d: SortDirection) => ({ date: d }),
  // The Credit Notes screen shares one sort with its Sales Returns tab.
  returnDate: (d: SortDirection) => ({ date: d }),
  customerName: (d: SortDirection) => ({ customer: { name: d } }),
};

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AR_CREDITS', action: 'view' }, async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 50, maxLimit: 100 });
  const status = searchParams.get('status');

  const where: any = { organizationId: orgId };
  if (status) where.status = status;

  const search = searchParams.get('search');
  if (search) where.OR = [
    { number: { contains: search, mode: 'insensitive' } },
    { customer: { name: { contains: search, mode: 'insensitive' } } },
    { sourceInvoice: { number: { contains: search, mode: 'insensitive' } } },
    { salesReturn: { number: { contains: search, mode: 'insensitive' } } },
  ];
  const settlementType = searchParams.get('settlementType');
  if (settlementType) where.settlementType = settlementType;
  const [data, total] = await Promise.all([
    prisma.creditNote.findMany({
      where, skip: (page - 1) * limit, take: limit,
      orderBy: parseSortParams(searchParams, CREDIT_NOTE_SORTS, [{ date: 'desc' }, { id: 'desc' }]),
      include: {
        customer: { select: { id: true, name: true, code: true } },
        salesReturn: { select: { id: true, number: true } },
        sourceInvoice: { select: { id: true, number: true } },
      },
    }),
    prisma.creditNote.count({ where }),
  ]);

  return listResponse(data, total, page, limit);
});

// POST creates a DRAFT credit note. The GL posting (DR Sales-Return / CR AR)
// is deferred to the DRAFT → APPLIED transition handled in `[id]/route.ts`,
// so an unapproved draft never hits the ledger. Any client-supplied status
// is ignored — applying happens through the PUT handler only.
export const POST = withPermission({ module: 'AR_CREDITS', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);
  const body = await req.json();
  const parsed = createCreditNoteInputSchema.safeParse(body);
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid credit note payload', 400);
  const d = parsed.data;

  const creditNote = await prisma.$transaction(async (tx) => {
    // Tenant isolation: the customer + any source refs must belong to this org,
    // else they'd leak through the GET `include` joins (customer / sourceInvoice
    // / salesReturn) — or attach this org's note to another org's document.
    await validateForeignKey(tx.customer, { id: d.customerId, organizationId: orgId }, 'Customer not found in organization');
    if (d.sourceInvoiceId) {
      await tx.$queryRaw`SELECT "id" FROM "SalesInvoice" WHERE "id" = ${d.sourceInvoiceId} AND "organizationId" = ${orgId} FOR UPDATE`;
      await validateForeignKey(tx.salesInvoice, { id: d.sourceInvoiceId, organizationId: orgId }, 'Source invoice not found in organization');
    }
    if (d.salesReturnId) {
      await validateForeignKey(tx.salesReturn, { id: d.salesReturnId, organizationId: orgId }, 'Sales return not found in organization');
    }
    await validateNoteRefundAccount(tx, orgId, d.settlementType, d.settlementAccountId, d.arAccountId);
    const number = await nextNumber(tx, 'CreditNote', 'number', 'CRN', orgId);
    const saved = await tx.creditNote.create({
      data: {
        ...d,
        number,
        organizationId: orgId,
        amount: roundMoneyDecimal(d.amount),
        taxAmount: roundMoneyDecimal(d.applyTax === false ? 0 : (d.taxAmount ?? 0)),
        date: new Date(d.date),
        status: 'DRAFT',
      },
    });
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'CreditNote', entityId: saved.id, action: 'CREATE', payload: { number: saved.number } });
    return saved;
  });

  return ok(creditNote, 201);
});
