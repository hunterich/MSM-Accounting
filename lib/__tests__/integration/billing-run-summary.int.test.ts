import { afterAll, expect, it } from 'vitest';
import { prisma, createTestOrg, cleanupOrg, disconnect } from './harness';
import { recordBillingRun } from '../../billing-run-summary';

afterAll(disconnect);

it('keeps separate company and job summaries and retains failures across empty retries', async () => {
  const a = await createTestOrg();
  const b = await createTestOrg();
  try {
    await recordBillingRun(a.orgId, 'recurring-invoices', async () => ({ generated: 0, errors: [{ templateId: 'template-a', error: 'Accounting period "private" is closed/locked' }] }));
    await recordBillingRun(a.orgId, 'recurring-invoices', async () => ({ generated: 0, errors: [] }));
    await recordBillingRun(a.orgId, 'subscriptions', async () => ({ generated: 1, errors: [], invoices: [{ invoiceId: 'invoice-a', invoiceNumber: 'INV-A' }] }));
    await recordBillingRun(b.orgId, 'recurring-invoices', async () => ({ generated: 0, errors: [] }));
    const rows = await prisma.billingRunSummary.findMany({ where: { organizationId: { in: [a.orgId, b.orgId] } } });
    expect(rows).toHaveLength(3);
    const failed = rows.find(row => row.organizationId === a.orgId && row.kind === 'recurring-invoices')!;
    expect(failed.errorCount).toBe(1);
    expect(JSON.stringify(failed.details)).not.toContain('private');
    expect(rows.find(row => row.organizationId === b.orgId)?.lastActivityAt).toBeNull();
    expect(rows.find(row => row.kind === 'subscriptions')?.generated).toBe(1);
  } finally { await cleanupOrg(a.orgId); await cleanupOrg(b.orgId); }
});
