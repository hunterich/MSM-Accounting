import { NextRequest } from 'next/server';
import { corsPreflightResponse } from '@/lib/cors';
import { ok, requireOrg } from '@/lib/api-utils';
import { withPermission } from '@/lib/authz';
import { runDueRecurringInvoices } from '@/lib/recurring-invoices';
import { recordBillingRun } from '@/lib/billing-run-summary';

export const runtime = 'nodejs';
export async function OPTIONS() { return corsPreflightResponse(); }
export const POST = withPermission({ module: 'AR_INVOICES', action: 'create' }, async (req: NextRequest) => {
  const result = await recordBillingRun(requireOrg(req), 'recurring-invoices', () => runDueRecurringInvoices(requireOrg(req), req.headers.get('x-user-id')));
  // Keep the existing response contract; invoice IDs are available through the
  // separately authorized run-summary endpoint.
  return ok({ generated: result.generated, invoiceNumbers: result.invoiceNumbers, errors: result.errors });
});
