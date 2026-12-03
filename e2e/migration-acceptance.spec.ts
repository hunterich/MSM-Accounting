import { expect, test } from '@playwright/test'
import * as XLSX from 'xlsx'
import { accountingCompany, api, cleanupAccountingCompany, db, expectJournal } from './accounting-helpers'

test.setTimeout(120_000)
test.afterEach(async () => { await cleanupAccountingCompany() })
test.afterAll(async () => { await db.$disconnect() })

test('wizard corrects rejected rows before committing the complete file', async ({ page }) => {
  const { orgId } = await accountingCompany(page)
  await page.goto('/tools?tab=migration-wizard')
  await page.getByLabel('Cutover date').fill('2026-01-01')
  await page.getByRole('button', { name: 'Start migration' }).click()
  await page.getByRole('button', { name: 'Skip this step' }).click()
  const batch = await db.migrationBatch.findFirstOrThrow({ where: { organizationId: orgId } })
  const upload = async (csv: string) => {
    await page.locator('input[type=file]').setInputFiles({ name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await page.getByRole('button', { name: 'Next: preview' }).click()
    await page.getByRole('button', { name: 'Stage 2 rows' }).click()
  }
  await upload('name,email\nAlpha,alpha@example.com\nBeta,bad-email')
  await expect(page.getByText(/1 valid rows are staged/)).toBeVisible()
  await expect(page.getByText(/Row 3:/)).toBeVisible()
  let staged = (await db.migrationBatch.findUniqueOrThrow({ where: { id: batch.id } })).stagedData as { customers: Array<{ name: string }> }
  expect(staged.customers.map(c => c.name)).toEqual(['Alpha'])
  await page.getByRole('button', { name: 'Back to mapping' }).click()
  await page.getByRole('button', { name: 'Back to upload' }).click()
  await expect(page.getByRole('button', { name: 'Skip this step' })).toBeDisabled()
  await upload('name,email\nAlpha,alpha@example.com\nBeta,beta@example.com')
  await expect.poll(async () => {
    const data = (await db.migrationBatch.findUniqueOrThrow({ where: { id: batch.id } })).stagedData as { customers: Array<{ name: string }> }
    return data.customers.map(c => c.name)
  }).toEqual(['Alpha', 'Beta'])
  await expect(page.getByRole('button', { name: 'Skip this step' })).toBeEnabled()
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Skip this step' }).click()
  await expect(page.getByText('All checks pass — ready to commit')).toBeVisible()
  await page.getByRole('button', { name: 'Continue to commit' }).click()
  await page.getByRole('button', { name: 'Commit migration' }).click()
  await expect.poll(async () => (await db.migrationBatch.findUniqueOrThrow({ where: { id: batch.id } })).status).toBe('COMMITTED')
  const customers = await db.customer.findMany({ where: { organizationId: orgId, migrationBatchId: batch.id }, orderBy: { name: 'asc' } })
  expect(customers.map(c => [c.name, c.email])).toEqual([['Alpha', 'alpha@example.com'], ['Beta', 'beta@example.com']])
})

test('opening balances uploaded through every step land once and match the reports', async ({ page }) => {
  const CUTOVER = '2026-01-01'
  const { orgId } = await accountingCompany(page)
  await page.goto('/tools?tab=migration-wizard')
  await page.getByLabel('Cutover date').fill(CUTOVER)
  await page.getByRole('button', { name: 'Start migration' }).click()

  // Each step accepts the file, maps its Indonesian headers unaided and stages every row.
  const stage = async (name: string, buffer: Buffer, rows: number) => {
    await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
    await page.getByRole('button', { name: 'Next: preview' }).click()
    await page.getByRole('button', { name: `Stage ${rows} row${rows === 1 ? '' : 's'}`, exact: true }).click()
  }
  const csv = (...lines: string[]) => Buffer.from(lines.join('\n'))
  const bills = (amount: string) => csv('Pemasok,No Faktur,Tanggal,Jatuh Tempo,Sisa', `CV Gamma,OB-BILL-1,10/12/2025,09/01/2026,${amount}`)

  await stage('akun.csv', csv('Kode Akun,Nama Akun,Tipe Akun,Akun Induk', '1-1050,Kas Kecil,ASSET,1-0000'), 1)
  await stage('pelanggan.csv', csv('Nama Pelanggan', 'PT Alpha', 'PT Beta'), 2)
  await stage('pemasok.csv', csv('Nama Pemasok', 'CV Gamma'), 1)
  await stage('barang.csv', csv('Nama Barang,Kode Barang,Stok Awal,Nilai Awal', 'Widget,OB-WIDGET,10,1.000.000'), 1)
  // The trial balance arrives as a real Excel workbook with numeric cells.
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Kode Akun', 'Debet', 'Kredit'],
    ['1-1050', 300_000.5, 0],
    ['1-1200', 1_500_000.25, 0],
    ['1-1300', 1_000_000, 0],
    ['2-1000', 0, 800_000],
    ['3-9000', 0, 2_000_000.75],
  ]))
  await stage('neraca-saldo.xlsx', Buffer.from(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })), 5)
  await stage('piutang.csv', csv('Pelanggan,No Faktur,Tanggal,Jatuh Tempo,Sisa',
    'PT Alpha,OB-INV-1,15/11/2025,15/12/2025,"1.000.000,25"', 'PT Beta,OB-INV-2,20/12/2025,19/01/2026,500.000'), 2)

  // Open bills 100,000 short of the AP control account: the wizard refuses to go on.
  await stage('hutang.csv', bills('700.000'), 1)
  await expect(page.getByText("Some checks don't match")).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Open AP ties to AP control' }).getByLabel('Fail')).toBeVisible()
  await expect(page.getByLabel('Fail')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Continue to commit' })).toBeDisabled()
  expect(await db.journalEntry.count({ where: { organizationId: orgId } })).toBe(0)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await stage('hutang.csv', bills('800.000'), 1)
  await expect(page.getByText('All checks pass — ready to commit')).toBeVisible()
  await page.getByRole('button', { name: 'Continue to commit' }).click()
  await page.getByRole('button', { name: 'Commit migration' }).click()

  // The final screen reads the live trial balance back for the user to verify.
  await expect(page.getByText('Migration committed.')).toBeVisible()
  for (const [code, debit, credit] of [
    ['1-1050', 'Rp 300.000,50', 'Rp 0,00'],
    ['1-1200', 'Rp 1.500.000,25', 'Rp 0,00'],
    ['1-1300', 'Rp 1.000.000,00', 'Rp 0,00'],
    ['2-1000', 'Rp 0,00', 'Rp 800.000,00'],
    ['3-9000', 'Rp 0,00', 'Rp 2.000.000,75'],
  ]) {
    const cells = page.getByRole('row').filter({ hasText: code }).getByRole('cell')
    await expect(cells.nth(2)).toHaveText(debit)
    await expect(cells.nth(3)).toHaveText(credit)
  }

  // One journal only: the migrated invoices, bill and stock post nothing more.
  const entries = await db.journalEntry.findMany({ where: { organizationId: orgId } })
  expect(entries.map(e => [e.source, e.date.toISOString().slice(0, 10)])).toEqual([['OPENING', CUTOVER]])
  await expectJournal(orgId, entries[0].id, [
    ['1-1050', 300_000.5, 0], ['1-1200', 1_500_000.25, 0], ['1-1300', 1_000_000, 0], ['2-1000', 0, 800_000], ['3-9000', 0, 2_000_000.75],
  ])
  for (const [kind, owing] of [['ar', 1_500_000.25], ['ap', 800_000]] as const) {
    const aging = await api(page, `/reports/${kind}?type=aging&asOfDate=${CUTOVER}`)
    expect(aging.summary.netOutstanding).toBe(owing)
    const reconciliation = await api(page, `/reports/control-reconciliation?kind=${kind}&asOfDate=${CUTOVER}`)
    expect(reconciliation.totals).toEqual({ glBalance: owing, subledgerBalance: owing, difference: 0 })
  }
  const invoices = await db.salesInvoice.findMany({ where: { organizationId: orgId }, include: { customer: true }, orderBy: { number: 'asc' } })
  expect(invoices.map(i => [i.number, i.customer.name, i.issueDate.toISOString().slice(0, 10), i.dueDate?.toISOString().slice(0, 10), Number(i.totalAmount)])).toEqual([
    ['OB-INV-1', 'PT Alpha', '2025-11-15', '2025-12-15', 1_000_000.25],
    ['OB-INV-2', 'PT Beta', '2025-12-20', '2026-01-19', 500_000],
  ])
  const stock = await db.inventoryLedgerEntry.findMany({ where: { organizationId: orgId, item: { sku: 'OB-WIDGET' } } })
  expect(stock.map(s => [Number(s.qtyIn), Number(s.valueChange)])).toEqual([[10, 1_000_000]])
})
