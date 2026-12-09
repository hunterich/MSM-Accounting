import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse } from '@/lib/cors';
import { err, listResponse, nextNumber, ok, parsePaginationParams, requireOrg, validateForeignKey, logAuditTx } from '@/lib/api-utils';
import { roundMoneyDecimal } from '@/lib/money-decimal';
import { withPermission } from '@/lib/authz';
import { createDebitNoteInputSchema } from '@/types/api';
import { validateNoteRefundAccount } from '@/lib/note-refund-account';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AP_DEBITS', action: 'view' }, async function GET(req: NextRequest) {
  const orgId = requireOrg(req);
  const { searchParams, page, limit } = parsePaginationParams(req, { limit: 50, maxLimit: 100 });
  const status = searchParams.get('status');

  const where: any = { organizationId: orgId };
  if (status) where.status = status;

  const search = searchParams.get('search');
  if (search) where.OR = [
    { number: { contains: search, mode: 'insensitive' } },
    { vendor: { name: { contains: search, mode: 'insensitive' } } },
    { sourceBill: { number: { contains: search, mode: 'insensitive' } } },
    { purchaseReturn: { number: { contains: search, mode: 'insensitive' } } },
  ];
  const settlementType = searchParams.get('settlementType');
  if (settlementType) where.settlementType = settlementType;
  const [data, total] = await Promise.all([
    prisma.debitNote.findMany({
      where, skip: (page - 1) * limit, take: limit,
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      include: {
        vendor: { select: { id: true, name: true, code: true } },
        purchaseReturn: { select: { id: true, number: true } },
        sourceBill: { select: { id: true, number: true } },
      },
    }),
    prisma.debitNote.count({ where }),
  ]);

  return listResponse(data, total, page, limit);
});

// POST creates a DRAFT debit note. The GL posting (DR AP / CR Purchase-Return)
// is deferred to the DRAFT → APPLIED transition handled in `[id]/route.ts`,
// so an unapproved draft never hits the ledger. Any client-supplied status
// is ignored — applying happens through the PUT handler only.
export const POST = withPermission({ module: 'AP_DEBITS', action: 'create' }, async function POST(req: NextRequest) {
  const orgId = requireOrg(req);
  const body = await req.json();
  const parsed = createDebitNoteInputSchema.safeParse(body);
  if (!parsed.success) return err(parsed.error.issues[0]?.message || 'Invalid debit note payload', 400);
  const d = parsed.data;

  const debitNote = await prisma.$transaction(async (tx) => {
    // Tenant isolation: the vendor + any source refs must belong to this org,
    // else they'd leak through the GET `include` joins (vendor / sourceBill /
    // purchaseReturn) — or attach this org's note to another org's document.
    await validateForeignKey(tx.vendor, { id: d.vendorId, organizationId: orgId }, 'Vendor not found in organization');
    if (d.sourceBillId) {
      await validateForeignKey(tx.bill, { id: d.sourceBillId, organizationId: orgId }, 'Source bill not found in organization');
    }
    if (d.purchaseReturnId) {
      await validateForeignKey(tx.purchaseReturn, { id: d.purchaseReturnId, organizationId: orgId }, 'Purchase return not found in organization');
    }
    await validateNoteRefundAccount(tx, orgId, d.settlementType, d.settlementAccountId, d.apAccountId);
    const number = await nextNumber(tx, 'DebitNote', 'number', 'DBN', orgId);
    const saved = await tx.debitNote.create({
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
    await logAuditTx(tx, { orgId, actorId: req.headers.get('x-user-id'), entityType: 'DebitNote', entityId: saved.id, action: 'CREATE', payload: { number: saved.number } });
    return saved;
  });

  return ok(debitNote, 201);
});
