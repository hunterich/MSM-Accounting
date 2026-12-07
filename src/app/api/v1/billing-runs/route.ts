import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { ApiError, ok } from '@/lib/api-utils';
import { authActor, requirePermission, withPermission } from '@/lib/authz';
import { getInvoiceAccessContext } from '@/lib/document-access';
import { corsPreflightResponse } from '@/lib/cors';

export const runtime = 'nodejs';
export async function OPTIONS() { return corsPreflightResponse(); }

export const GET = withPermission({ module: 'AR_INVOICES', action: 'view' }, async (req: NextRequest) => {
  const { orgId, userId } = authActor(req);
  const kind = new URL(req.url).searchParams.get('kind');
  if (kind !== 'recurring-invoices' && kind !== 'subscriptions') throw new ApiError('Invalid billing run type', 400);
  if (kind === 'subscriptions') await requirePermission(req, 'SETTINGS', 'view');
  const access = await getInvoiceAccessContext(orgId, userId);
  // Counts and errors cover the whole company, so OWN access is insufficient.
  if (access.invoiceAccessScope !== 'ALL') throw new ApiError('Full invoice access is required to view billing run summaries', 403);
  const summary = await prisma.billingRunSummary.findUnique({
    where: { organizationId_kind: { organizationId: orgId, kind } },
    select: { lastCheckedAt: true, lastActivityAt: true, generated: true, errorCount: true, details: true },
  });
  if (!summary || !summary.details || typeof summary.details !== 'object' || Array.isArray(summary.details)) return ok(summary);
  const details = summary.details as { invoices?: unknown; errors?: Array<{ sourceId?: string | null; message: string }> };
  const ids = (details.errors ?? []).flatMap(item => item.sourceId ? [item.sourceId] : []);
  const labels = new Map<string, string>();
  if (ids.length && kind === 'recurring-invoices') {
    const templates = await prisma.recurringInvoice.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, title: true } });
    templates.forEach(template => labels.set(template.id, template.title));
  } else if (ids.length) {
    const subscriptions = await prisma.subscription.findMany({ where: { organizationId: orgId, id: { in: ids } },
      select: { id: true, customer: { select: { name: true } }, plan: { select: { name: true } } } });
    subscriptions.forEach(subscription => labels.set(subscription.id, `${subscription.customer.name} — ${subscription.plan.name}`));
  }
  return ok({ ...summary, details: { ...details, errors: (details.errors ?? []).map(item => ({ ...item, label: item.sourceId ? labels.get(item.sourceId) ?? null : null })) } });
});
