import { expect, test } from '@playwright/test';
import { accountingCompany, cleanupAccountingCompany, db } from './accounting-helpers';

test.afterEach(async () => { await cleanupAccountingCompany(); });
test.afterAll(async () => { await db.$disconnect(); });

test('shows the recorded billing failure to an authorized finance user', async ({ page }) => {
  const { orgId } = await accountingCompany(page);
  await db.billingRunSummary.create({ data: {
    organizationId: orgId, kind: 'recurring-invoices', lastCheckedAt: new Date(), lastActivityAt: new Date(),
    generated: 0, errorCount: 1,
    details: { invoices: [], errors: [{ sourceId: null, message: 'Accounting period is closed or locked.' }] },
  } });
  await page.goto('/ar/recurring');
  await expect(page.getByText('0 invoice(s) created; 1 failed.', { exact: false })).toBeVisible();
  await expect(page.getByText('Accounting period is closed or locked.')).toBeVisible();
});
