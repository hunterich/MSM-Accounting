import { test, expect, type Page, type TestInfo } from '@playwright/test'
import * as XLSX from 'xlsx'
import { accountingCompany, cleanupAccountingCompany, api, choose, db, DATE } from './accounting-helpers'
import { addCostLayer } from '../lib/inventory-costing'
import { loadOrgAccountDefaults, resolveAccountDefaultId } from '../lib/account-defaults'

// ECOM-01 (#182): a marketplace order that sells beyond stock, settled when the
// goods arrive (approved Weighted Average policy, docs/INV-02-NEGATIVE-STOCK.md).
// Each step saves a screenshot for operator review; CI uploads them as the
// `e2e-screenshots` artifact. The order file is synthetic.

test.setTimeout(180_000)
test.afterEach(cleanupAccountingCompany)
test.afterAll(async () => { await db.$disconnect() })

const SHOT_DIR = 'e2e-screenshots/marketplace-negative-stock'

async function shot(page: Page, testInfo: TestInfo, name: string) {
  const path = `${SHOT_DIR}/${name}.png`
  await page.screenshot({ path, fullPage: true })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

async function balance(orgId: string, code: string) {
  const lines = await db.journalLine.findMany({ where: { account: { organizationId: orgId, code }, entry: { status: 'POSTED' } } })
  return lines.reduce((sum, line) => sum + Number(line.debit) - Number(line.credit), 0)
}

async function stock(orgId: string) {
  const rows = await db.inventoryLedgerEntry.findMany({ where: { organizationId: orgId } })
  return {
    quantity: rows.reduce((sum, row) => sum + Number(row.qtyIn) - Number(row.qtyOut), 0),
    value: rows.reduce((sum, row) => sum + Number(row.valueChange), 0),
  }
}

function orderFile() {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{
    'No. Pesanan': 'NEGSTOCK1001', 'SKU Induk': 'JOURNEY-1', 'Nama Produk': 'Journey Widget', 'Total Harga Produk': 14000,
    'Jumlah': 7, 'Harga Setelah Diskon': 2000, 'Status Pesanan': 'Telah Dikirim', 'Waktu Pengiriman Diatur': DATE,
  }]), 'Matched Orders')
  return { name: 'shopee-orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer }
}

test('Shopee order beyond stock is costed at estimate, then settled on the receipt date', async ({ page }, testInfo) => {
  const { orgId, vendor, customer, item } = await accountingCompany(page)
  // The company does not allow negative stock: marketplace imports do anyway.
  await db.organization.update({ where: { id: orgId }, data: { costingMethod: 'WEIGHTED_AVERAGE', allowNegativeStock: false, taxEnabled: false } })
  await db.$transaction(async tx => {
    const accounts = await tx.account.findMany({ where: { organizationId: orgId, isActive: true } })
    const inventory = resolveAccountDefaultId(accounts, await loadOrgAccountDefaults(tx, orgId), 'inventoryAsset')
    await addCostLayer(tx, orgId, item.id, null, 5, 1000, 'PURCHASE', 'negative-stock-e2e', new Date('2026-09-01'), undefined, inventory)
  })
  const wallet = await db.bankAccount.create({ data: { organizationId: orgId, name: 'Cash and Bank', bankName: 'Cash and Bank' } })
  const conn = await db.ecommerceConnection.create({ data: {
    organizationId: orgId, platform: 'SHOPEE', shopName: 'Negative stock shop', customerId: customer.id,
    holdingAccountId: wallet.id, mappings: { fees: {}, shipping: {}, others: {} },
  } })

  // 1. Import a Shopee order for 7 units with only 5 in stock.
  await page.goto('/ar/invoices')
  await page.getByRole('button', { name: 'Import', exact: true }).click()
  await choose(page, 'Select shop...', 'Negative stock shop')
  await page.locator('input[type=file]').setInputFiles(orderFile())
  await expect(page.getByText('NEGSTOCK1001', { exact: true }).first()).toBeVisible()
  await shot(page, testInfo, '01-order-file-7-units')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByRole('button', { name: /Import 1 New/ })).toBeVisible()
  await shot(page, testInfo, '02-ready-to-import')
  const imported = page.waitForResponse(r => r.url().endsWith(`/integrations/${conn.id}/import`) && r.request().method() === 'POST', { timeout: 60_000 })
  await page.getByRole('button', { name: /Import 1 New/ }).click()
  const response = await imported
  expect(response.ok(), await response.text()).toBeTruthy()
  await expect(page.getByText('Import Complete', { exact: true })).toBeVisible({ timeout: 30_000 })
  await shot(page, testInfo, '03-import-complete')

  // The sale is costed at the estimate: 7 × 1,000, leaving 2 units short.
  const invoice = await db.salesInvoice.findFirstOrThrow({ where: { organizationId: orgId, poNumber: 'NEGSTOCK1001' }, include: { lines: true } })
  expect(invoice.issueDate.toISOString().slice(0, 10)).toBe(DATE)
  expect(Number(invoice.lines[0].cogsAmount)).toBe(7000)
  expect(await stock(orgId)).toEqual({ quantity: -2, value: -2000 })
  expect(await balance(orgId, '1-1300')).toBe(-2000)
  expect(await balance(orgId, '5-1000')).toBe(7000)

  await page.goto('/inventory/valuation')
  await expect(page.getByRole('heading', { name: 'Stock Valuation' })).toBeVisible()
  await expect(page.getByText('Journey Widget').first()).toBeVisible()
  await shot(page, testInfo, '04-stock-valuation-2-units-short')

  // 2. The missing 2 units arrive at 1,200 each, through Receive Goods.
  const po = await api(page, '/purchase-orders', { vendorId: vendor.id, date: DATE, status: 'APPROVED', taxable: false,
    subtotal: 2400, totalAmount: 2400, lines: [{ itemId: item.id, description: item.name, quantity: 2, price: 1200, lineTotal: 2400 }] }, 'POST')
  await page.goto('/ap/receiving')
  await page.getByRole('row').filter({ hasText: po.number }).getByRole('button', { name: 'Receive', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Receive Goods' })
  await expect(dialog.getByRole('button', { name: 'Confirm Receipt' })).toBeEnabled()
  await shot(page, testInfo, '05-receive-2-units-at-1200')
  const received = page.waitForResponse(r => r.url().endsWith(`/purchase-orders/${po.id}/receive`) && r.request().method() === 'POST')
  await dialog.getByRole('button', { name: 'Confirm Receipt' }).click()
  const receiptResponse = await received
  expect(receiptResponse.ok(), await receiptResponse.text()).toBeTruthy()
  await expect(dialog).not.toBeVisible()

  // The 400 difference posts to COGS on the receipt date; the sale is unchanged.
  const receipt = await db.bill.findFirstOrThrow({ where: { organizationId: orgId, poId: po.id } })
  const settlements = await db.inventoryShortfallSettlement.findMany({ where: { organizationId: orgId } })
  expect(settlements).toHaveLength(1)
  expect(Number(settlements[0].estimatedValue)).toBe(2000)
  expect(Number(settlements[0].actualValue)).toBe(2400)
  expect(Number(settlements[0].cogsAdjustment)).toBe(400)
  expect(settlements[0].date.toISOString().slice(0, 10)).toBe(receipt.issueDate.toISOString().slice(0, 10))
  const journal = await db.journalEntry.findUniqueOrThrow({ where: { id: settlements[0].journalEntryId! } })
  expect(journal.date.toISOString().slice(0, 10)).toBe(receipt.issueDate.toISOString().slice(0, 10))
  expect(await stock(orgId)).toEqual({ quantity: 0, value: 0 })
  expect(await balance(orgId, '1-1300')).toBe(0)
  expect(await balance(orgId, '5-1000')).toBe(7400)
  expect(Number((await db.salesInvoiceLine.findFirstOrThrow({ where: { invoiceId: invoice.id } })).cogsAmount)).toBe(7000)

  await page.goto('/inventory/valuation')
  await expect(page.getByRole('heading', { name: 'Stock Valuation' })).toBeVisible()
  await shot(page, testInfo, '06-stock-valuation-after-receipt')

  await page.goto('/gl/journals')
  await page.getByPlaceholder('Search entry no. or memo...').fill('Stock shortage')
  await expect(page.getByText(/Stock shortage cost settlement/).first()).toBeVisible({ timeout: 15_000 })
  await shot(page, testInfo, '07-cogs-settlement-journal')

  const trial = await api(page, `/reports/gl?type=trial-balance&asOfDate=${new Date().toISOString().slice(0, 10)}`)
  expect(trial.summary.endingDebit).toBeCloseTo(trial.summary.endingCredit, 2)
})
