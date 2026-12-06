import { prisma } from '@/lib/prisma';

export type BillingRunKind = 'recurring-invoices' | 'subscriptions';
type Result = { generated: number; errors: Array<{ error: string; templateId?: string; subscriptionId?: string }>; invoices?: Array<{ invoiceId: string; invoiceNumber: string }> };

// Never persist raw exception messages: database errors can contain private data.
export function billingFailureMessage(message: string): string {
  if (/accounting period.*closed|closed\/locked|fiscal year.*closed/i.test(message)) return 'Accounting period is closed or locked.';
  if (/inactive or unavailable item/i.test(message)) return 'An item is inactive or unavailable.';
  if (/account.*(inactive|unavailable|not found|not postable)/i.test(message)) return 'An account is inactive or unavailable.';
  if (/no admin user/i.test(message)) return 'No active administrator is available to request approval.';
  return 'Generation failed. Check the document settings and retry.';
}

/** Record the last activity without changing billing success when monitoring fails. */
export async function recordBillingRun<T extends Result>(orgId: string, kind: BillingRunKind, work: () => Promise<T>): Promise<T> {
  let result: T | undefined;
  let fatal: unknown;
  let failed = false;
  try { result = await work(); } catch (error) { failed = true; fatal = error; }
  const errors = result?.errors ?? (failed ? [{ error: fatal instanceof Error ? fatal.message : '' }] : []);
  const generated = result?.generated ?? 0;
  const now = new Date();
  const activity = generated > 0 || errors.length > 0;
  const details = {
    invoices: (result?.invoices ?? []).slice(0, 50),
    errors: errors.slice(0, 50).map(error => ({
      sourceId: error.templateId ?? error.subscriptionId ?? null,
      message: billingFailureMessage(error.error),
    })),
  };
  try {
    await prisma.billingRunSummary.upsert({
      where: { organizationId_kind: { organizationId: orgId, kind } },
      create: { organizationId: orgId, kind, lastCheckedAt: now, ...(activity ? { lastActivityAt: now, generated, errorCount: errors.length, details } : {}) },
      update: { lastCheckedAt: now, ...(activity ? { lastActivityAt: now, generated, errorCount: errors.length, details } : {}) },
    });
  } catch {
    // Generation may already have committed; an observability failure must not
    // turn it into a failed request and invite duplicate manual retries.
    console.error('[billing] Could not save run summary');
  }
  if (failed) throw fatal;
  return result!;
}
