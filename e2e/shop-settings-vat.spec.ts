import { test, expect } from '@playwright/test';
import { accountingCompany, cleanupAccountingCompany, db, api } from './accounting-helpers';

test.setTimeout(120_000);
test.afterEach(cleanupAccountingCompany);
test.afterAll(() => db.$disconnect());

test('saving shop VAT preserves mappings and changes future import review only', async ({ page }) => {
  const { orgId, customer, item } = await accountingCompany(page);
  await db.organization.update({ where: { id: orgId }, data: { taxEnabled: true, taxDefaultRate: 11 } });
  const expense = await db.account.findFirstOrThrow({ where: { organizationId: orgId, type: 'EXPENSE', isActive: true, isPostable: true } });
  const wallet = await db.bankAccount.create({ data: { organizationId: orgId, name: 'Shop VAT wallet', bankName: 'Wallet' } });
  const shop = await db.ecommerceConnection.create({ data: {
    organizationId: orgId, platform: 'SHOPEE', shopName: 'Shop VAT test', customerId: customer.id, holdingAccountId: wallet.id,
    mappings: { paymentMode: 'direct', vatInclusive: false, fees: { platformFeeAccountId: expense.id },
      shipping: {}, others: { notes: 'Keep this mapping note' } },
  } });
  const review = () => api(page, `/integrations/${shop.id}/import/preview`, {
    options: { recordPayment: false }, orders: [{ orderNo: 'VAT-TEST-1', issueDate: '2026-09-15', shipmentDate: '2026-09-15',
      sourceTotal: '100000', missingDate: false, lines: [{ itemId: item.id, description: item.name, quantity: 1, unitPrice: 100000 }] }],
  }, 'POST');
  expect((await review()).orders[0].invoiceTotal).toBe(111000);
  const beforeInvoices = await db.salesInvoice.count({ where: { organizationId: orgId } });
  const beforeJournals = await db.journalEntry.count({ where: { organizationId: orgId } });

  await page.goto('/integrations');
  const row = page.getByRole('row').filter({ hasText: 'Shop VAT test' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Shop settings' }).click();
  await page.getByRole('button', { name: 'Edit VAT and accounting mappings' }).click();
  const vat = page.getByLabel('Sale prices already include VAT.');
  await expect(vat).not.toBeChecked();
  await vat.check();
  const saved = page.waitForResponse(response => response.url().endsWith(`/api/v1/integrations/${shop.id}`) && response.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Save Connection' }).click();
  const response = await saved;
  expect(response.ok(), await response.text()).toBeTruthy();
  await expect(page.getByRole('heading', { name: 'Edit accounting settings — Shop VAT test' })).not.toBeVisible();

  const stored = await db.ecommerceConnection.findUniqueOrThrow({ where: { id: shop.id } });
  expect(stored.holdingAccountId).toBe(wallet.id);
  expect(stored.mappings).toMatchObject({ paymentMode: 'direct', vatInclusive: true,
    fees: { platformFeeAccountId: expense.id }, others: { notes: 'Keep this mapping note' } });
  expect((await review()).orders[0].invoiceTotal).toBe(100000);
  expect(await db.salesInvoice.count({ where: { organizationId: orgId } })).toBe(beforeInvoices);
  expect(await db.journalEntry.count({ where: { organizationId: orgId } })).toBe(beforeJournals);

  await page.reload();
  await page.getByRole('row').filter({ hasText: 'Shop VAT test' }).getByRole('button', { name: 'Shop settings' }).click();
  await page.getByRole('button', { name: 'Edit VAT and accounting mappings' }).click();
  await expect(page.getByLabel('Sale prices already include VAT.')).toBeChecked();
});
