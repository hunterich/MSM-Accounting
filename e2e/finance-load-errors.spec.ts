import { expect, test } from '@playwright/test';

const cases = [
  {
    view: 'payment reconciliation',
    url: '/banking/reconciliation',
    path: '/api/v1/reconciliation/payments',
    success: { summary: { totalMatched: 0, totalUnmatched: 0, totalUnmatchedBankTx: 0, matchRate: 0 }, matched: [], unmatchedPayments: [], unmatchedBankTx: [] },
    successText: 'Match Rate',
  },
  {
    view: 'bank reconciliation report',
    url: '/reports/bank-reconciliation',
    path: '/api/v1/reports/banking',
    success: { rows: [], summary: { totalAccounts: 0, totalUnmatched: 0, totalUnmatchedAmount: 0 } },
    successText: 'Unmatched Lines',
    exportButton: 'Export CSV',
  },
  {
    view: 'stock valuation',
    url: '/inventory/valuation',
    path: '/api/v1/inventory/valuation',
    success: { items: [], summary: { totalItems: 0, totalValue: 0 } },
    successText: 'No data available',
    exportButton: 'Export Excel',
  },
  {
    view: 'inventory items',
    url: '/inventory/items',
    path: '/api/v1/items',
    success: { data: [], total: 0, page: 1, limit: 20 },
    successText: 'No data available',
    exportButton: 'Export',
  },
];

for (const scenario of cases) {
  test(`${scenario.view} distinguishes a failed load from a valid empty result`, async ({ page }) => {
    let fail = true;
    await page.addInitScript(() => {
      sessionStorage.setItem('msm-active-org', 'load-test-org');
      localStorage.setItem('msm:app-updates:read:load-test-user', JSON.stringify(['2026-10-08.1']));
    });
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === scenario.path) {
        return fail
          ? route.fulfill({ status: 503, json: { error: 'Simulated response failure' } })
          : route.fulfill({ json: scenario.success });
      }
      if (path.endsWith('/auth/me')) return route.fulfill({ json: {
        user: { id: 'load-test-user', fullName: 'Synthetic tester', email: 'load-test@example.test' },
        org: { id: 'load-test-org', name: 'Synthetic company', costingMethod: 'FIFO' },
        roleType: 'ADMIN', permissions: [],
        memberships: [{ orgId: 'load-test-org', name: 'Synthetic company', roleType: 'ADMIN' }],
      } });
      if (path.endsWith('/access-schedule')) return route.fulfill({ json: { allowed: true, exempt: true, timezone: 'Asia/Jakarta', schedule: {}, serverNow: new Date().toISOString() } });
      if (path.endsWith('/organization/settings')) return route.fulfill({ json: { id: 'load-test-org', displayName: 'Synthetic company', costingMethod: 'FIFO' } });
      if (/\/bank-(statements|transactions)$/.test(path)) return route.fulfill({ json: { data: [], total: 0 } });
      return route.fulfill({ json: [] });
    });

    await page.goto(scenario.url);
    const warning = page.getByRole('alert').filter({ hasText: `Could not load ${scenario.view}.` });
    const result = page.getByText(scenario.successText, { exact: true });
    await expect(warning).toBeVisible();
    await expect(result).not.toBeVisible();
    if (scenario.exportButton) {
      await expect(page.getByRole('button', { name: scenario.exportButton, exact: true })).toBeDisabled();
    }

    fail = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(warning).not.toBeVisible();
    await expect(result).toBeVisible();
  });
}
