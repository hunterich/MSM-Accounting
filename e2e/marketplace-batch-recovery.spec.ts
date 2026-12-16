import { test, expect } from '@playwright/test';
import * as XLSX from 'xlsx';
import { accountingCompany, cleanupAccountingCompany, db, choose } from './accounting-helpers';

test.setTimeout(120_000);
test.afterEach(cleanupAccountingCompany);
test.afterAll(() => db.$disconnect());

test('rechecks after a batch response is lost before allowing another import', async ({ page }) => {
  const { orgId, customer, item } = await accountingCompany(page);
  const shop = await db.ecommerceConnection.create({ data: {
    organizationId: orgId, platform: 'SHOPEE', shopName: 'Batch test shop', customerId: customer.id,
  } });

  // The preview and posting responses are simulated: no invoices are written.
  // The second response is lost, and the subsequent preview reports the first
  // 50 as already imported, just as the server's duplicate check would.
  let acknowledged = 0;
  const batchSizes: number[] = [];
  await page.route(`**/api/v1/integrations/${shop.id}/import**`, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    const body = request.postDataJSON() as { orders: Array<{ orderNo: string; sourceTotal?: string }> };
    const headers = { 'access-control-allow-origin': 'http://localhost:5273', 'access-control-allow-credentials': 'true' };
    if (new URL(request.url()).pathname.endsWith('/preview')) {
      const rows = body.orders.map((order, index) => ({
        orderNo: order.orderNo, status: index < acknowledged ? 'already_imported' : 'create',
        sourceTotal: 2000, invoiceTotal: index < acknowledged ? null : 2000,
        taxAmount: index < acknowledged ? null : 0, difference: index < acknowledged ? null : 0,
      }));
      const create = rows.length - acknowledged;
      return route.fulfill({ json: { reviewContext: 'test-settings', create, logisticsUpdates: 0, alreadyImported: acknowledged, blocked: 0,
        amountDifferences: 0, sourceTotal: create * 2000, invoiceTotal: create * 2000, taxAmount: 0,
        paymentAccountMissing: false, setupErrors: [], orders: rows }, headers });
    }
    batchSizes.push(body.orders.length);
    if (batchSizes.length === 2) return route.abort('failed');
    acknowledged += body.orders.length;
    return route.fulfill({ json: { created: body.orders.length, logisticsUpdated: 0, skipped: 0, failed: [] }, headers });
  });

  const wb = XLSX.utils.book_new();
  const headers = ['No. Pesanan', 'Status Pesanan', 'Waktu Pesanan Dibuat', 'SKU Induk', 'Nama Produk',
    'Harga Setelah Diskon', 'Jumlah', 'Subtotal Pesanan', 'Waktu Pesanan Selesai'];
  const rows = Array.from({ length: 51 }, (_, i) => [
    `ORDER${1000 + i}`, 'Selesai', '2026-09-15 10:00', item.sku, item.name, 2000, 1, 2000, '2026-09-16 10:00',
  ]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...rows]), 'Matched Orders');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  await page.goto('/ar/invoices');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.locator('.fixed.inset-0').filter({ has: page.getByRole('heading', { name: /Import .* Invoices/ }) });
  await choose(page, 'Select shop...', 'Batch test shop');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await expect(dialog.getByText('Total Rows')).toBeVisible();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByText('All products are matched to inventory items.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('radio', { name: /^Leave unpaid until settlement/ }).check();
  const fallbackDate = dialog.locator('#marketplace-import-fallback-date');
  if (await fallbackDate.isVisible()) await fallbackDate.fill('2026-09-15');
  await dialog.getByRole('button', { name: 'Import 51 New / Update 0 Logistics' }).click();
  await expect(dialog.getByText(/Responses received for 50 of 51 orders/)).toBeVisible();
  await expect(dialog.getByText(/last request may have partially completed/i)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import 1 New / Update 0 Logistics' })).toBeEnabled();
  expect(batchSizes).toEqual([50, 1]);
});
