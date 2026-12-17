// e2e/purchase-order-supplier-prices.spec.ts
//
// A new PO line for a catalog item takes its price from the supplier price list
// for the order date. Saving must never be silently dropped while that lookup is
// in flight or after it fails.
import { test, expect, type Page, type Route } from '@playwright/test'
import { accountingCompany, cleanupAccountingCompany, choose, DATE, db } from './accounting-helpers'

test.setTimeout(90_000)
test.use({ actionTimeout: 15_000 })
test.afterEach(async () => { await cleanupAccountingCompany() })
test.afterAll(async () => { await db.$disconnect() })

const forOrderDate = (url: URL) => url.pathname.endsWith('/supplier-prices/for-order') && url.searchParams.get('date') === DATE

async function fillPO(page: Page, vendorName: string, itemName: string) {
  await page.goto('/ap/pos/new')
  await choose(page, 'Search & select vendor…', vendorName)
  await page.getByLabel('Order date').fill(DATE)
  await page.getByPlaceholder('Search SKU or name to add…').filter({ visible: true }).fill(itemName)
  await page.getByText(itemName, { exact: true }).click()
}

test('Save while supplier prices load waits for them, then saves with the settled price', async ({ page }) => {
  const { orgId, vendor, item } = await accountingCompany(page)
  await db.supplierPrice.create({ data: {
    organizationId: orgId, vendorId: vendor.id, itemId: item.id, unit: item.unit,
    effectiveDate: new Date('2026-09-01'), price: 900,
  } })
  let release!: () => void
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(forOrderDate, async (route: Route) => { await released; await route.continue() })
  const alerts: string[] = []
  page.on('dialog', d => { alerts.push(d.message()); void d.dismiss() })

  await fillPO(page, vendor.name, item.name)
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Checking supplier prices… the order will save as soon as they load.')
  expect(await db.purchaseOrder.count({ where: { organizationId: orgId } })).toBe(0)

  release()
  await page.waitForURL(url => url.pathname === '/ap/pos')
  expect(alerts).toEqual([])
  const po = await db.purchaseOrder.findFirstOrThrow({ where: { organizationId: orgId }, include: { lines: true } })
  expect(po.lines).toHaveLength(1)
  expect(Number(po.lines[0].price)).toBe(900)
})

test('Save after the supplier price lookup fails says why instead of doing nothing', async ({ page }) => {
  const { orgId, vendor, item } = await accountingCompany(page)
  await page.route(forOrderDate, route => route.fulfill({ status: 500, json: { error: 'boom' } }))
  await fillPO(page, vendor.name, item.name)
  await expect(page.getByRole('alert')).toContainText('Could not load supplier prices')

  const dialog = page.waitForEvent('dialog').then(async d => {
    expect(d.message()).toContain('Could not load supplier prices for this order date')
    await d.dismiss()
  })
  await Promise.all([dialog, page.getByRole('button', { name: 'Save draft', exact: true }).click()])
  expect(page.url()).toContain('/ap/pos/new')
  expect(await db.purchaseOrder.count({ where: { organizationId: orgId } })).toBe(0)
})
