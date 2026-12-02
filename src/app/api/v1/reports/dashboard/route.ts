import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { withPermission } from '@/lib/authz';
import { requireOrg, ok, err, ApiError } from '@/lib/api-utils';
import { corsPreflightResponse } from '@/lib/cors';
import { reportDate } from '@/lib/subledger-history';
import { readDashboardSales } from '@/lib/dashboard-sales';
import { readJournalTotals } from '@/lib/journal-totals';
import { buildProfitLossReport } from '@/lib/gl-reporting';
import { loadOrgAccountDefaults } from '@/lib/account-defaults';
import { loadProfitLossClassification } from '@/lib/profit-loss-classification';
import { asMoney } from '@/lib/money';
import { readCustomerSales } from '@/lib/sales-summary';

export const runtime = 'nodejs';
export async function OPTIONS() { return corsPreflightResponse(); }

export const GET = withPermission({ module: 'REPORTS', action: 'view' }, async (req: NextRequest) => {
  const orgId = requireOrg(req);
  const params = new URL(req.url).searchParams;
  const type = params.get('type');
  if (type !== 'sales' && type !== 'profit-loss' && type !== 'customers') return err('Unknown dashboard report type', 400);
  let from: Date, to: Date;
  try {
    from = reportDate(params.get('dateFrom'), false);
    to = reportDate(params.get('dateTo'), true);
  } catch { throw new ApiError('Invalid report date', 400); }
  if (from > to) return err('dateFrom must be before or equal to dateTo', 400);
  if (type === 'customers') {
    const asOf = reportDate(null, true);
    const rows = await readCustomerSales(prisma, { organizationId: orgId, dateFrom: from, dateTo: to > asOf ? asOf : to });
    return ok({ rows: rows.slice(0, 10), grandTotal: asMoney(rows.reduce((sum, row) => sum + row.total, 0)) });
  }
  if (type === 'sales') {
    // Start of the Jakarta day: invoices due today are not overdue yet.
    return ok(await readDashboardSales(prisma, orgId, from, to, reportDate(null, false), reportDate(null, true)));
  }
  const [accounts, defaults, lines] = await Promise.all([
    // All accounts: a header with journal lines must not drop out of the P&L (#228).
    prisma.account.findMany({ where: { organizationId: orgId } }),
    loadOrgAccountDefaults(prisma, orgId),
    readJournalTotals(prisma, { entry: { organizationId: orgId, status: 'POSTED', source: { not: 'CLOSING' }, date: { gte: from, lte: to } } }),
  ]);
  // Same COGS split as the profit and loss report (#241).
  const classification = await loadProfitLossClassification(prisma, orgId, accounts, defaults);
  const { summary } = buildProfitLossReport(accounts, lines, classification);
  return ok({
    income: summary.totalRevenue,
    cogs: summary.costOfGoodsSold,
    expenditure: asMoney(summary.totalExpense - summary.costOfGoodsSold),
    profit: summary.netIncome,
  });
});
