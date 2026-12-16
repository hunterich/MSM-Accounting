import { test, expect } from '@playwright/test';

test('statement matching browses older pages and sends a server-side reference search', async ({ page }) => {
  const org = 'synthetic-bank-candidates';
  const date = '2026-06-01T00:00:00Z';
  const tx = (i: number) => ({
    id: `tx-${i}`, date, amount: '100.00', number: null,
    reference: i === 51 ? 'TARGET-001' : `recent-${i}`,
    description: i === 51 ? 'Older receipt' : `New receipt ${i}`,
  });
  const matchingRequests: unknown[] = [];
  const searches: string[] = [];
  let selected = false;
  await page.addInitScript(() => {
    localStorage.setItem('msm:app-updates:read:demo', JSON.stringify(['2026-10-08.1']));
  });
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'access-control-allow-origin': request.headers().origin ?? '*',
      'access-control-allow-headers': 'content-type,x-active-org',
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET,PUT,OPTIONS',
    };
    const send = (json: unknown) => route.fulfill({ headers, json });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname.endsWith('/auth/me')) return send({
      user: { id: 'demo', fullName: 'UI Test', email: 'ui@example.invalid' },
      org: { id: org, name: 'Synthetic bank test' },
      roleType: 'ADMIN', memberships: [{ orgId: org, name: 'Synthetic bank test', roleType: 'ADMIN' }],
    });
    if (url.pathname.endsWith('/access-schedule')) return send({ allowed: true, exempt: true, timezone: 'Asia/Jakarta', schedule: {}, serverNow: new Date().toISOString() });
    if (url.pathname.endsWith('/reconciliation/payments')) return send({
      matched: [], unmatchedPayments: [], unmatchedBankTx: [],
      summary: { totalMatched: 0, totalUnmatched: 0, totalUnmatchedBankTx: 0, matchRate: 0 },
    });
    if (url.pathname.endsWith('/bank-statements')) {
      const statement = { id: 'stmt', bankAccountId: 'bank', filename: 'test.csv', importedAt: date, totalLines: 1 };
      return send(url.searchParams.has('statementId') ? { ...statement, lines: [{
        id: 'line', date, description: 'Statement credit', amount: 100,
        matchStatus: selected ? 'MATCHED' : 'UNMATCHED', matchedTxId: selected ? 'tx-51' : null,
      }] } : { data: [statement] });
    }
    if (url.pathname.endsWith('/bank-statements/line/candidates')) {
      const term = url.searchParams.get('search');
      if (term) {
        searches.push(term);
        return send({ data: term === 'TARGET-001' ? [tx(51)] : [], nextCursor: null });
      }
      const after = url.searchParams.get('after');
      return send(after === 'tx-50' ? { data: [tx(51)], nextCursor: null } :
        after === 'tx-25' ? { data: Array.from({ length: 25 }, (_, i) => tx(i + 26)), nextCursor: 'tx-50' } :
          { data: Array.from({ length: 25 }, (_, i) => tx(i + 1)), nextCursor: 'tx-25' });
    }
    if (url.pathname.endsWith('/bank-statements/line') && request.method() === 'PUT') {
      matchingRequests.push(request.postDataJSON());
      selected = true;
      return send({ id: 'line', matchedTxId: 'tx-51' });
    }
    if (url.pathname.includes('settings')) return send({});
    if (request.method() !== 'GET') return route.abort();
    return send([]);
  });

  await page.goto(`/banking/reconciliation?org=${org}`);
  await page.getByRole('combobox').filter({ has: page.getByRole('option', { name: /test\.csv/ }) }).selectOption('stmt');
  await page.getByRole('button', { name: /^Match to transaction/ }).click();
  await expect(page.getByRole('button', { name: /^Older receipt/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('button', { name: /^New receipt 50\b/ })).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('button', { name: /^Older receipt/ })).toBeVisible();
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect(page.getByRole('button', { name: /^Older receipt/ })).toHaveCount(0);
  await page.getByLabel('Reference or description').fill('TARGET-001');
  await page.locator('form').filter({ has: page.getByLabel('Reference or description') })
    .getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: /^Older receipt/ }).click();
  await expect(page.getByRole('button', { name: 'Unmatch', exact: true })).toBeVisible();
  expect(searches).toEqual(['TARGET-001']);
  expect(matchingRequests).toEqual([{ action: 'match', matchedTxId: 'tx-51' }]);
});
