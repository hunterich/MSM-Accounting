// e2e/marketplace-import-modal.spec.ts
//
// Shopee import dialog at a 1366×768 laptop size: the totals and the import
// button stay on screen while the review scrolls, keyboard focus starts on the
// shop selector and stays inside the dialog, and closing returns focus to the
// Import button. The preview is simulated and any real import request is
// blocked, so nothing is posted.
import { test, expect, type Page } from '@playwright/test'
import * as XLSX from 'xlsx'
import { accountingCompany, cleanupAccountingCompany, db } from './accounting-helpers'

test.setTimeout(120_000)
test.use({ viewport: { width: 1366, height: 768 } })
test.afterEach(cleanupAccountingCompany)
test.afterAll(() => db.$disconnect())

const focusInsideDialog = (page: Page) => page.evaluate(() => {
  const dialog = document.querySelector('[role="dialog"][aria-modal="true"]')
  return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement))
})

test('import dialog keeps its action reachable and keyboard focus inside', async ({ page }) => {
  const { orgId, customer, item } = await accountingCompany(page)
  const shop = await db.ecommerceConnection.create({ data: {
    organizationId: orgId, platform: 'SHOPEE', shopName: 'Laptop test shop', customerId: customer.id,
  } })

  const postedImports: string[] = []
  await page.route(`**/api/v1/integrations/${shop.id}/import**`, async route => {
    const request = route.request()
    if (request.method() !== 'POST') return route.continue()
    const headers = { 'access-control-allow-origin': 'http://localhost:5273', 'access-control-allow-credentials': 'true' }
    if (!new URL(request.url()).pathname.endsWith('/preview')) {
      postedImports.push(request.url())
      return route.abort('failed')
    }
    const body = request.postDataJSON() as { orders: Array<{ orderNo: string }> }
    // A realistic review: several blocked orders make the dialog taller than the screen.
    const rows = body.orders.map((order, index) => index < 8
      ? { orderNo: order.orderNo, status: 'blocked', reason: 'No usable order date in the export', sourceTotal: 2000, invoiceTotal: null, taxAmount: null, difference: null }
      : { orderNo: order.orderNo, status: 'create', sourceTotal: 2000, invoiceTotal: 2220, taxAmount: 220, difference: 0 })
    const create = rows.filter(r => r.status === 'create').length
    return route.fulfill({ headers, json: {
      reviewContext: 'test-settings', create, logisticsUpdates: 0, alreadyImported: 0, blocked: 8, amountDifferences: 0,
      sourceTotal: create * 2000, invoiceTotal: create * 2220, taxAmount: create * 220,
      paymentAccountMissing: false, setupErrors: [], orders: rows,
    } })
  })

  const wb = XLSX.utils.book_new()
  const header = ['No. Pesanan', 'Status Pesanan', 'Waktu Pesanan Dibuat', 'SKU Induk', 'Nama Produk',
    'Harga Setelah Diskon', 'Jumlah', 'Subtotal Pesanan', 'Waktu Pesanan Selesai']
  const rows = Array.from({ length: 12 }, (_, i) => [
    `LAPTOP${1000 + i}`, 'Selesai', '2026-09-15 10:00', item.sku, item.name, 2000, 1, 2000, '2026-09-16 10:00',
  ])
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Orders')
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer

  await page.goto('/ar/invoices')
  const opener = page.getByRole('button', { name: 'Import', exact: true })
  await opener.click()
  const dialog = page.getByRole('dialog', { name: /Import .* Invoices/ })
  await expect(dialog).toBeVisible()

  // Focus starts on the shop selector, which works from the keyboard.
  const shopSelect = dialog.getByRole('combobox', { name: 'Shop connection' })
  await expect(shopSelect).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Laptop test')
  await expect(dialog.getByText('SHOPEE — Laptop test shop')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(shopSelect).toContainText('Laptop test shop')
  await expect(shopSelect).toBeFocused()

  // Tab and Shift+Tab never leave the dialog.
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press(key)
      expect(await focusInsideDialog(page), `${key} #${i + 1} left the dialog`).toBe(true)
    }
  }

  await dialog.locator('input[type=file]').setInputFiles({ name: 'orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer })
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: 'Next' }).click()

  // Payment choices say what they record.
  await expect(dialog.getByRole('radio', { name: /^Record receipt now/ })).toBeVisible()
  await expect(dialog.getByRole('radio', { name: /^Leave unpaid until settlement/ })).toBeVisible()
  await expect(dialog.getByText('Unpaid', { exact: true })).toHaveCount(0)

  // The import button and totals stay on screen, before and after scrolling the review.
  const importButton = dialog.getByRole('button', { name: 'Import 4 New / Update 0 Logistics' })
  const summary = dialog.getByTestId('import-footer-summary')
  await expect(summary).toContainText('4 new · 8 blocked')
  await expect(summary).toContainText('Expected total')
  await expect(importButton).toBeInViewport({ ratio: 1 })
  // The review really is taller than the dialog: it scrolls under the pinned footer.
  const overflow = await dialog.locator('.overflow-y-auto').first().evaluate(el => el.scrollHeight - el.clientHeight)
  expect(overflow).toBeGreaterThan(100)
  await dialog.getByText('Pre-import review').scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 3000)
  await expect(importButton).toBeInViewport({ ratio: 1 })
  await expect(summary).toBeInViewport({ ratio: 1 })

  // Closing (and confirming the discard) returns focus to the Import button.
  page.once('dialog', d => void d.accept())
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()
  expect(postedImports).toEqual([])
})
