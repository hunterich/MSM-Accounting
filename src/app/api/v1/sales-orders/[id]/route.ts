import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { corsPreflightResponse, withCors } from '@/lib/cors';
import { ApiError, logAudit, validateForeignKey, unexpectedErrorResponse } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { calculateSalesOrderTotal, CreditLimitError, enforceCustomerCreditLimit } from '@/lib/credit-limit';
import { updateSalesOrderInputSchema } from '@/types/api';
import { routeForApproval } from '@/lib/approval/engine';
import { assertItemsActive } from '@/lib/item-availability';

export const runtime = 'nodejs';

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function OPTIONS() {
  return corsPreflightResponse();
}

export const GET = withPermission({ module: 'AR_SALES_ORDERS', action: 'view' }, async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const orgId = req.headers.get('x-org-id');
    if (!orgId) return withCors(NextResponse.json({ error: 'Unauthenticated' }, { status: 401 }));

    const so = await prisma.salesOrder.findFirst({
      where: { id, organizationId: orgId },
      include: { items: true },
    });
    if (!so) return withCors(NextResponse.json({ error: 'Not found' }, { status: 404 }));
    return withCors(NextResponse.json(so));
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
});

export const PUT = withPermission({ module: 'AR_SALES_ORDERS', action: 'edit' }, async (req: NextRequest, context: RouteContext) => {
  try {
    const { id } = await context.params;
    const orgId  = req.headers.get('x-org-id');
    const userId = req.headers.get('x-user-id');
    if (!orgId || !userId) return withCors(NextResponse.json({ error: 'Unauthenticated' }, { status: 401 }));

    const body = await req.json();
    const parsed = updateSalesOrderInputSchema.safeParse(body);
    if (!parsed.success) {
      return withCors(NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid sales order payload', issues: parsed.error.issues }, { status: 400 }));
    }
    const { customerName, customerId, issueDate, expiryDate, number, notes, status, items } = parsed.data;

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.salesOrder.findFirst({
        where: { id, organizationId: orgId },
        include: { items: { select: { productId: true } } },
      });
      if (!existing) return null;
      // INVOICED is released only by voiding/deleting its invoice; a pending
      // order is decided by the approval engine; a cancelled one may only be
      // reopened as a draft. CONFIRMED is reached only via DRAFT (approval-routed).
      if (existing.status === 'INVOICED') {
        throw new ApiError('An invoiced sales order cannot be edited; void or delete its invoice first', 422);
      }
      if (existing.status === 'PENDING_APPROVAL') {
        throw new ApiError('Sales order is awaiting approval; approve or reject it first', 422);
      }
      if (existing.status === 'CANCELLED' && status !== 'DRAFT') {
        throw new ApiError('A cancelled sales order can only be reopened as a draft', 422);
      }
      if (items) {
        await assertItemsActive(tx, orgId, items.map((item) => item.productId), {
          allowItemIds: existing.items.flatMap((item) => item.productId ? [item.productId] : []),
        });
      }
      const resolvedCustomerId = customerId === undefined ? existing.customerId : (customerId || null);
      const resolvedCustomerName = customerName ?? existing.customerName;

      if (resolvedCustomerId) {
        await validateForeignKey(tx.customer, { id: resolvedCustomerId, organizationId: orgId, status: 'ACTIVE' }, 'Customer not found in organization');
        if (items) {
          await enforceCustomerCreditLimit(tx, {
            organizationId: orgId,
            customerId: resolvedCustomerId,
            customerName: resolvedCustomerName,
            documentAmount: calculateSalesOrderTotal(items),
          });
        }
      }

      const nextStatus = status;

      const result = await tx.salesOrder.update({
        where: { id },
        data: {
          ...(customerName !== undefined && { customerName }),
          ...(customerId  !== undefined && { customerId }),
          ...(issueDate   !== undefined && { issueDate:  new Date(issueDate) }),
          ...(expiryDate  !== undefined && { expiryDate: expiryDate ? new Date(expiryDate) : null }),
          ...(number      !== undefined && { number }),
          ...(notes       !== undefined && { notes }),
          ...(nextStatus  !== undefined && { status: nextStatus }),
          ...(items       !== undefined && {
            items: {
              deleteMany: {},
              create: items.map((item: any) => ({
                productId:   item.productId   || null,
                code:        item.code        || null,
                description: item.description || '',
                quantity:    item.quantity    ?? 1,
                unit:        item.unit        || 'PCS',
                price:       item.price       ?? 0,
                discount:    item.discount    ?? 0,
              })),
            },
          }),
        },
        include: { items: true },
      });

      // Auto-route the DRAFT → CONFIRMED finalize through the approval engine.
      // The update above may have already stamped status='CONFIRMED'; if approval
      // is required, hold the SO at PENDING_APPROVAL instead. (SOs post no GL.)
      if (existing.status === 'DRAFT' && nextStatus === 'CONFIRMED') {
        const routed = await routeForApproval(tx, {
          orgId,
          userId,
          documentType: 'SALES_ORDER',
          documentId: id,
        });
        if (routed) {
          return tx.salesOrder.update({
            where: { id },
            data: { status: 'PENDING_APPROVAL', updatedAt: new Date() },
            include: { items: true },
          });
        }
      }

      return result;
    });

    if (!updated) return withCors(NextResponse.json({ error: 'Not found' }, { status: 404 }));

    logAudit({ orgId, actorId: userId, entityType: 'SalesOrder', entityId: id, action: 'UPDATE', payload: body });
    return withCors(NextResponse.json(updated));
  } catch (error) {
    if (error instanceof ApiError) {
      return withCors(NextResponse.json({ error: error.message }, { status: error.status }));
    }
    if (error instanceof CreditLimitError) {
      return withCors(NextResponse.json({ error: error.message }, { status: error.status }));
    }
    return unexpectedErrorResponse(error);
  }
});

export const DELETE = withPermission({ module: 'AR_SALES_ORDERS', action: 'delete' }, async (req: NextRequest, context: RouteContext) => {
  try {
    const { id } = await context.params;
    const orgId  = req.headers.get('x-org-id');
    const userId = req.headers.get('x-user-id');
    if (!orgId) return withCors(NextResponse.json({ error: 'Unauthenticated' }, { status: 401 }));

    const result = await prisma.salesOrder.deleteMany({ where: { id, organizationId: orgId } });
    if (result.count === 0) return withCors(NextResponse.json({ error: 'Not found' }, { status: 404 }));
    logAudit({ orgId, actorId: userId, entityType: 'SalesOrder', entityId: id, action: 'DELETE' });
    return withCors(NextResponse.json({ deleted: true }));
  } catch (error) {
    return unexpectedErrorResponse(error);
  }
});
