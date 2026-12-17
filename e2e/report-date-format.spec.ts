// e2e/report-date-format.spec.ts
//
// Trial Balance shows the same unambiguous date ("7 Dec 2026") in the filter,
// the report tab and the report header, whatever the browser's date order,
// and still requests the exact business day. Read-only: it only runs a report.
import { test, expect } from '@playwright/test'
import { login } from './helpers'

test.use({ locale: 'en-US' })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem('msm-workspace') } catch { /* ignore */ } })
  await login(page)
})

test('Trial Balance filter and report agree on an unambiguous date', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', e => pageErrors.push(e.message))
  await page.goto('/reports')
  await page.locator('#main-content').getByRole('button', { name: 'General Ledger' }).click()
  await page.getByText('Trial Balance', { exact: true }).first().click()

  const asOf = page.getByRole('textbox', { name: 'Report as-of date' })
  await expect(asOf).toHaveValue(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/)

  // Day-first typing (the Indonesian convention) is read as 7 December.
  await asOf.fill('07/12/2026')
  await asOf.blur()
  await expect(asOf).toHaveValue('7 Dec 2026')

  // A month-first date that cannot be day-first is flagged, not guessed.
  await asOf.fill('12/31/2026')
  await expect(asOf).toHaveAttribute('aria-invalid', 'true')
  await asOf.fill('7 Dec 2026')
  await expect(asOf).not.toHaveAttribute('aria-invalid', 'true')

  // The calendar button opens the browser picker without errors.
  await page.getByRole('button', { name: 'Open calendar' }).click()
  await page.keyboard.press('Escape')

  const request = page.waitForRequest(r => r.url().includes('/reports/gl') && r.url().includes('trial-balance'))
  await page.getByRole('button', { name: 'Tampilkan', exact: true }).click()
  expect(new URL((await request).url()).searchParams.get('asOfDate')).toBe('2026-12-07')

  await expect(page.getByText('Trial Balance · 7 Dec 2026')).toBeVisible()
  await expect(page.getByText('As of 7 Dec 2026').first()).toBeVisible()
  await expect(page.getByText(/12\/07\/2026|07\/12\/2026/)).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test('an unreadable date stays on screen and blocks the report until fixed', async ({ page }) => {
  const reportRequests: string[] = []
  page.on('request', r => { if (r.url().includes('/reports/gl')) reportRequests.push(r.url()) })
  await page.goto('/reports')
  await page.locator('#main-content').getByRole('button', { name: 'General Ledger' }).click()
  await page.getByText('Trial Balance', { exact: true }).first().click()

  const asOf = page.getByRole('textbox', { name: 'Report as-of date' })
  const run = page.getByRole('button', { name: 'Tampilkan', exact: true })
  await asOf.fill('7 Dec 2026')
  await asOf.blur()
  await expect(run).toBeEnabled()

  // 31 Feb doesn't exist. Leaving the box keeps the text and the error;
  // it does not silently fall back to 7 Dec.
  await asOf.fill('31/02/2026')
  await asOf.blur()
  await expect(asOf).toHaveValue('31/02/2026')
  await expect(asOf).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText('Use a date like 7 Dec 2026')).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Fix the highlighted date to run the report.' })).toBeVisible()
  await expect(run).toBeDisabled()
  await run.click({ force: true })
  await asOf.press('Enter')
  await page.waitForTimeout(500)
  expect(reportRequests).toEqual([])
  await expect(asOf).toHaveValue('31/02/2026')

  // Reset Filter clears the bad text, even back to the same date.
  await page.getByRole('button', { name: 'Reset Filter' }).click()
  await expect(asOf).not.toHaveAttribute('aria-invalid', 'true')
  await expect(asOf).toHaveValue(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/)
  await expect(run).toBeEnabled()
  await asOf.fill('31/02/2026')
  await expect(run).toBeDisabled()

  // Correcting it unblocks the report, which asks for the corrected day.
  await asOf.fill('28/02/2026')
  await expect(run).toBeEnabled()
  await expect(page.getByText('Fix the highlighted date to run the report.')).toHaveCount(0)
  const request = page.waitForRequest(r => r.url().includes('/reports/gl') && r.url().includes('trial-balance'))
  await run.click()
  expect(new URL((await request).url()).searchParams.get('asOfDate')).toBe('2026-02-28')
  await expect(page.getByText('As of 28 Feb 2026').first()).toBeVisible()
})
