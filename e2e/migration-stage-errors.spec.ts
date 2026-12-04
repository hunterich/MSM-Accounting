import { expect, test } from '@playwright/test';
import { validateRows } from '../lib/migration/schemas';

test('rejected migration rows stay visible until the complete corrected file is staged', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/api/v1/migration/batches/test-batch/stage', async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    const errors = requests.length === 1 ? [{ row: 3, message: 'Invalid email address' }] : [];
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ staged: errors.length ? 1 : 2, errors }) });
  });
  await page.goto('/e2e/fixtures/migration-stage.html');
  const upload = async (csv: string) => {
    await page.locator('input[type=file]').setInputFiles({
      name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
    });
    await page.getByRole('button', { name: 'Next: preview' }).click();
    await page.getByRole('button', { name: 'Stage 2 rows' }).click();
  };
  await upload('name,email\nAlpha,alpha@example.com\nBeta,bad-email');
  await expect(page.getByText('Row 3: Invalid email address')).toBeVisible();
  await expect(page.getByText(/1 valid rows are staged/)).toBeVisible();
  await expect(page.getByText('Step completed')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to mapping' }).click();
  await page.getByRole('button', { name: 'Back to upload' }).click();
  await expect(page.getByRole('button', { name: 'Skip this step' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('complete corrected file');
  await upload('name,email\nAlpha,alpha@example.com\nBeta,beta@example.com');
  await expect(page.getByText('Step completed')).toBeVisible();
  expect(requests).toEqual([
    { entity: 'customers', rows: [
      { name: 'Alpha', email: 'alpha@example.com' }, { name: 'Beta', email: 'bad-email' },
    ] },
    { entity: 'customers', rows: [
      { name: 'Alpha', email: 'alpha@example.com' }, { name: 'Beta', email: 'beta@example.com' },
    ] },
  ]);
});

test('a lost stage response prevents skipping until a complete retry succeeds', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/v1/migration/batches/test-batch/stage', async route => {
    if (++attempts === 1) return route.abort();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ staged: 1, errors: [] }) });
  });
  await page.goto('/e2e/fixtures/migration-stage.html');
  await page.locator('input[type=file]').setInputFiles({
    name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from('name,email\nAlpha,alpha@example.com'),
  });
  await page.getByRole('button', { name: 'Next: preview' }).click();
  await page.getByRole('button', { name: 'Stage 1 row' }).click();
  await page.getByRole('button', { name: 'Back to mapping' }).click();
  await page.getByRole('button', { name: 'Back to upload' }).click();
  await expect(page.getByRole('button', { name: 'Skip this step' })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('result is unconfirmed');
  await page.locator('input[type=file]').setInputFiles({
    name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from('name,email\nAlpha,alpha@example.com'),
  });
  await page.getByRole('button', { name: 'Next: preview' }).click();
  await page.getByRole('button', { name: 'Stage 1 row' }).click();
  await expect(page.getByText('Step completed')).toBeVisible();
});

test('invalid opening amounts remain visible and are rejected', async ({ page }) => {
  await page.route('**/api/v1/migration/batches/test-batch/stage', async route => {
    const body = route.request().postDataJSON();
    expect(body.rows[0].debit).toBe('Invalid number: 12oops');
    const result = validateRows('opening-journal', body.rows);
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ staged: result.valid.length, errors: result.errors }) });
  });
  await page.goto('/e2e/fixtures/migration-stage.html?entity=opening-journal');
  await page.locator('input[type=file]').setInputFiles({
    name: 'opening.csv', mimeType: 'text/csv', buffer: Buffer.from('accountCode,debit\n1110,12oops'),
  });
  await page.getByRole('button', { name: 'Next: preview' }).click();
  await expect(page.getByText('Invalid number: 12oops')).toBeVisible();
  await page.getByRole('button', { name: 'Stage 1 row' }).click();
  await expect(page.getByText(/Row 2:/)).toBeVisible();
  await expect(page.getByText('Step completed')).toHaveCount(0);
});
