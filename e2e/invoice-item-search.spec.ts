// e2e/invoice-item-search.spec.ts
//
// Sales invoice item picker: the SKU shown in the picker must find the item,
// as the name does, while inactive items and other companies' items stay out.
import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { accountingCompany, cleanupAccountingCompany, db } from './accounting-helpers'

const otherSku = `OTHER-${randomUUID().slice(0, 6).toUpperCase()}`
let otherItemId: string | undefined

test.afterEach(async () => {
  if (otherItemId) await db.item.delete({ where: { id: otherItemId } }).catch(() => undefined)
  otherItemId = undefined
  await cleanupAccountingCompany()
})

test('finds items by SKU or name and hides inactive and other-company items', async ({ page }) => {
  const { orgId } = await accountingCompany(page)
  await db.item.create({ data: { organizationId: orgId, sku: 'JOURNEY-OFF', name: 'Journey Retired', isActive: false } })
  // Same name prefix and a known SKU in a different company.
  const demoOrg = await db.organization.findFirstOrThrow({ where: { id: { not: orgId }, displayName: 'PT. Demo Accounting' } })
  otherItemId = (await db.item.create({ data: { organizationId: demoOrg.id, sku: otherSku, name: 'Journey Elsewhere' } })).id

  await page.goto('/ar/invoices/new')
  const search = page.getByPlaceholder('Type to search items or add custom line...')
  const results = search.locator('xpath=following-sibling::div[1]')

  for (const term of ['JOURNEY-1', 'journey-1 ', 'Journey Widget']) {
    await search.fill(term)
    await expect(results.getByText('Journey Widget', { exact: true })).toBeVisible()
  }

  await search.fill('Journey')
  await expect(results.getByText('Journey Widget', { exact: true })).toBeVisible()
  await expect(results.getByText('Journey Retired')).toHaveCount(0)
  await expect(results.getByText('Journey Elsewhere')).toHaveCount(0)

  for (const term of ['JOURNEY-OFF', otherSku]) {
    await search.fill(term)
    await expect(results.getByText(`Add "${term}"`)).toBeVisible()
  }

  // Picking the SKU match adds the real product line, not a custom line.
  await search.fill('JOURNEY-1')
  await results.getByText('Journey Widget', { exact: true }).click()
  await expect(page.getByPlaceholder('Description').first()).toHaveValue('Journey Widget')
})
