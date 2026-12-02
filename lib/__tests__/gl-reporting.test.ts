import { describe, expect, it } from 'vitest';
import {
  buildBalanceSheetReport,
  buildBalanceSheetMultiPeriodReport,
  buildCashFlowStatement,
  buildProfitLossReport,
  buildTrialBalanceReport,
} from '../gl-reporting';
import type {
  GlAccount,
  JournalLineRecord,
  TrialBalanceReport,
  ProfitLossReport,
  BalanceSheetReport,
  BalanceSheetMultiPeriodReport,
  CashFlowStatementReport,
} from '../gl-reporting';

const accounts: GlAccount[] = [
  { id: 'cash', code: '1-1000', name: 'Cash', type: 'ASSET', normalSide: 'DEBIT', isPostable: true },
  { id: 'ar', code: '1-1200', name: 'Accounts Receivable', type: 'ASSET', normalSide: 'DEBIT', isPostable: true },
  { id: 'ap', code: '2-1000', name: 'Accounts Payable', type: 'LIABILITY', normalSide: 'CREDIT', isPostable: true },
  { id: 'equity', code: '3-1000', name: 'Retained Earnings', type: 'EQUITY', normalSide: 'CREDIT', isPostable: true },
  { id: 'revenue', code: '4-1000', name: 'Sales Revenue', type: 'REVENUE', normalSide: 'CREDIT', isPostable: true },
  { id: 'expense', code: '5-1000', name: 'Operating Expense', type: 'EXPENSE', normalSide: 'DEBIT', isPostable: true },
];

const postedLines: JournalLineRecord[] = [
  { accountId: 'cash', debit: 1000, credit: 0 },
  { accountId: 'equity', debit: 0, credit: 1000 },
  { accountId: 'ar', debit: 800, credit: 0 },
  { accountId: 'revenue', debit: 0, credit: 800 },
  { accountId: 'expense', debit: 300, credit: 0 },
  { accountId: 'cash', debit: 0, credit: 300 },
  { accountId: 'cash', debit: 500, credit: 0 },
  { accountId: 'ap', debit: 0, credit: 500 },
];

describe('buildTrialBalanceReport', () => {
  it('returns balanced debit and credit totals', () => {
    const report: TrialBalanceReport = buildTrialBalanceReport(accounts, postedLines);

    expect(report.summary.totalDebit).toBe(2600);
    expect(report.summary.totalCredit).toBe(2600);
    expect(report.summary.endingDebit).toBe(2300);
    expect(report.summary.endingCredit).toBe(2300);
  });
});

describe('accounts flagged non-postable that still carry journal lines (#228)', () => {
  // Every account that should be postable is flipped to a header; reports
  // must still read their lines.
  const headerAccounts = accounts.map((account) => ({ ...account, isPostable: false }));
  const sum = (field: 'debit' | 'credit') => postedLines.reduce((total, line) => total + Number(line[field] || 0), 0);

  it('keeps the trial balance equal to the sum of all posted lines, whatever the flags', () => {
    for (const chart of [accounts, headerAccounts]) {
      const report = buildTrialBalanceReport(chart, postedLines);
      expect(report.summary.totalDebit).toBe(sum('debit'));
      expect(report.summary.totalCredit).toBe(sum('credit'));
    }
  });

  it('keeps the balance sheet, P&L and cash flow unchanged', () => {
    expect(buildBalanceSheetReport(headerAccounts, postedLines).summary)
      .toEqual(buildBalanceSheetReport(accounts, postedLines).summary);
    expect(buildProfitLossReport(headerAccounts, postedLines).summary)
      .toEqual(buildProfitLossReport(accounts, postedLines).summary);
    const cashFlowChart = (chart: GlAccount[]) => chart.map((account) => (
      account.id === 'cash' ? { ...account, reportGroup: 'Cash and Bank' } : account
    ));
    expect(buildCashFlowStatement(cashFlowChart(headerAccounts), [], postedLines).summary)
      .toEqual(buildCashFlowStatement(cashFlowChart(accounts), [], postedLines).summary);
  });

  it('omits header accounts that have no lines', () => {
    const chart = [...accounts, { id: 'assets-header', code: '1-0000', name: 'Assets', type: 'ASSET', normalSide: 'DEBIT', isPostable: false }];
    expect(buildTrialBalanceReport(chart, postedLines).rows.map((row) => row.accountId)).not.toContain('assets-header');
  });
});

describe('buildProfitLossReport', () => {
  it('summarizes revenue, expense, and net income', () => {
    const report: ProfitLossReport = buildProfitLossReport(accounts, postedLines);

    expect(report.summary.totalRevenue).toBe(800);
    expect(report.summary.totalExpense).toBe(300);
    expect(report.summary.netIncome).toBe(500);
    const section = (id: string) => report.sections.find((s) => s.id === id)!;
    expect(report.sections.map((s) => s.id)).toEqual(['REVENUE', 'COGS', 'EXPENSE', 'OTHER_INCOME', 'OTHER_EXPENSE']);
    expect(section('REVENUE').rows).toHaveLength(1);
    expect(section('EXPENSE').rows).toHaveLength(1);
    // Without a classification nothing moves out of revenue and operating expenses.
    expect(report.summary).toMatchObject({ netSales: 800, costOfGoodsSold: 0, grossProfit: 800, operatingExpenses: 300, operatingProfit: 500, otherIncome: 0, otherExpenses: 0 });
  });

  it('lays out gross profit, operating profit and other items when classified (#241)', () => {
    const plAccounts: GlAccount[] = [
      ...accounts,
      { id: 'returns', code: '4-1100', name: 'Sales Returns', type: 'REVENUE', normalSide: 'CREDIT', isPostable: true },
      { id: 'late-fee', code: '4-9100', name: 'Late Fee Income', type: 'REVENUE', normalSide: 'CREDIT', isPostable: true },
      { id: 'cogs', code: '5-0100', name: 'Cost of Goods Sold', type: 'EXPENSE', normalSide: 'DEBIT', isPostable: true },
      { id: 'disposal-loss', code: '5-9100', name: 'Loss on Asset Disposal', type: 'EXPENSE', normalSide: 'DEBIT', isPostable: true },
    ];
    const classification = new Map([
      ['late-fee', 'OTHER_INCOME'], ['cogs', 'COGS'], ['disposal-loss', 'OTHER_EXPENSE'],
    ] as const);
    const report = buildProfitLossReport(plAccounts, [
      ...postedLines,                                   // sales 800, operating expense 300
      { accountId: 'returns', debit: 50, credit: 0 },   // net sales 750
      { accountId: 'cogs', debit: 400, credit: 0 },
      { accountId: 'late-fee', debit: 0, credit: 20 },
      { accountId: 'disposal-loss', debit: 30, credit: 0 },
      { accountId: 'cash', debit: 0, credit: 460 },
      { accountId: 'ar', debit: 0, credit: 0 },
    ], classification);

    const section = (id: string) => report.sections.find((s) => s.id === id)!;
    expect(section('REVENUE').rows.map((r) => [r.accountCode, r.amount])).toEqual([['4-1000', 800], ['4-1100', -50]]);
    expect(section('COGS').rows.map((r) => r.accountId)).toEqual(['cogs']);
    expect(section('EXPENSE').rows.map((r) => r.accountId)).toEqual(['expense']);
    expect(section('OTHER_INCOME').rows.map((r) => r.accountId)).toEqual(['late-fee']);
    expect(section('OTHER_EXPENSE').rows.map((r) => r.accountId)).toEqual(['disposal-loss']);
    expect(report.summary).toEqual({
      netSales: 750, costOfGoodsSold: 400, grossProfit: 350,
      operatingExpenses: 300, operatingProfit: 50,
      otherIncome: 20, otherExpenses: 30,
      totalRevenue: 770, totalExpense: 730, netIncome: 40,
    });
  });

  it('keeps an expense account mislabelled as other income in operating expenses', () => {
    const report = buildProfitLossReport(accounts, postedLines, new Map([['expense', 'OTHER_INCOME']] as const));
    expect(report.sections.find((s) => s.id === 'EXPENSE')!.rows.map((r) => r.accountId)).toEqual(['expense']);
    expect(report.summary.netIncome).toBe(500);
  });

  it('reports sales returns and discounts as negative revenue, giving net sales (#220)', () => {
    // Contra revenue as the standard chart defines it: REVENUE with a CREDIT normal side.
    const withContra: GlAccount[] = [
      ...accounts,
      { id: 'returns', code: '4-1100', name: 'Sales Returns', type: 'REVENUE', normalSide: 'CREDIT', isPostable: true },
      { id: 'discount', code: '4-1200', name: 'Sales Discount', type: 'REVENUE', normalSide: 'CREDIT', isPostable: true },
    ];
    const report = buildProfitLossReport(withContra, [
      ...postedLines,
      { accountId: 'returns', debit: 100, credit: 0 },
      { accountId: 'ar', debit: 0, credit: 100 },
      { accountId: 'discount', debit: 20, credit: 0 },
      { accountId: 'cash', debit: 0, credit: 20 },
    ]);

    const revenue = report.sections[0];
    expect(revenue.rows.map((r) => [r.accountCode, r.amount])).toEqual([
      ['4-1000', 800], ['4-1100', -100], ['4-1200', -20],
    ]);
    expect(report.summary.totalRevenue).toBe(680);
    expect(report.summary.totalExpense).toBe(300);
    expect(report.summary.netIncome).toBe(380);
  });
});

describe('buildBalanceSheetReport', () => {
  it('adds current earnings into equity so the statement balances', () => {
    const report: BalanceSheetReport = buildBalanceSheetReport(accounts, postedLines);

    expect(report.summary.totalAssets).toBe(2000);
    expect(report.summary.totalLiabilities).toBe(500);
    expect(report.summary.totalEquity).toBe(1500);
    expect(report.summary.currentEarnings).toBe(500);
    expect(report.summary.totalLiabilitiesAndEquity).toBe(2000);

    const equitySection = report.sections.find((section) => section.id === 'EQUITY');
    expect(equitySection!.rows.some((row) => row.accountName === 'Current Earnings')).toBe(true);
  });
});

describe('buildBalanceSheetMultiPeriodReport', () => {
  it('compares two balance sheet snapshots and computes variances', () => {
    const current: BalanceSheetReport = buildBalanceSheetReport(accounts, postedLines);
    const compare: BalanceSheetReport = buildBalanceSheetReport(accounts, [
      { accountId: 'cash', debit: 900, credit: 0 },
      { accountId: 'equity', debit: 0, credit: 900 },
    ]);

    const report: BalanceSheetMultiPeriodReport = buildBalanceSheetMultiPeriodReport(current, compare);

    expect(report.summary.current.totalAssets).toBe(2000);
    expect(report.summary.compare.totalAssets).toBe(900);
    expect(report.summary.variance.totalAssets).toBe(1100);

    const assetSection = report.sections.find((section) => section.id === 'ASSET');
    const cashRow = assetSection!.rows.find((row) => row.accountId === 'cash');
    expect(cashRow!.currentAmount).toBe(1200);
    expect(cashRow!.compareAmount).toBe(900);
    expect(cashRow!.variance).toBe(300);
  });
});

describe('buildCashFlowStatement', () => {
  // Cash account needs a reportGroup containing "cash"/"bank" so isCashAccount() detects it.
  const cfAccounts: GlAccount[] = [
    { id: 'cash', code: '1-1000', name: 'Cash', type: 'ASSET', normalSide: 'DEBIT', isPostable: true, reportGroup: 'Cash & Bank' },
    { id: 'ar', code: '1-1200', name: 'Accounts Receivable', type: 'ASSET', normalSide: 'DEBIT', isPostable: true, reportGroup: 'Current Assets' },
    { id: 'fixed', code: '1-2000', name: 'Equipment', type: 'ASSET', normalSide: 'DEBIT', isPostable: true, reportGroup: 'Fixed Assets' },
    { id: 'equity', code: '3-1000', name: 'Owner Equity', type: 'EQUITY', normalSide: 'CREDIT', isPostable: true, reportGroup: 'Equity' },
    { id: 'revenue', code: '4-1000', name: 'Sales Revenue', type: 'REVENUE', normalSide: 'CREDIT', isPostable: true, reportGroup: 'Revenue' },
    { id: 'expense', code: '5-1000', name: 'Operating Expense', type: 'EXPENSE', normalSide: 'DEBIT', isPostable: true, reportGroup: 'Operating' },
  ];

  // Beginning balances: opening cash of 1000 funded by equity.
  const beginningLines: JournalLineRecord[] = [
    { accountId: 'cash', debit: 1000, credit: 0 },
    { accountId: 'equity', debit: 0, credit: 1000 },
  ];

  // Period activity touching cash + non-cash accounts:
  //   - Credit sale:        AR +800,  Revenue +800
  //   - Collect part of AR:  Cash +500, AR -500
  //   - Pay expense in cash: Expense 300, Cash -300
  //   - Buy equipment cash:  Fixed +200, Cash -200
  // Net cash movement = +500 - 300 - 200 = 0, so ending cash == beginning cash.
  const periodLines: JournalLineRecord[] = [
    { accountId: 'ar', debit: 800, credit: 0 },
    { accountId: 'revenue', debit: 0, credit: 800 },
    { accountId: 'cash', debit: 500, credit: 0 },
    { accountId: 'ar', debit: 0, credit: 500 },
    { accountId: 'expense', debit: 300, credit: 0 },
    { accountId: 'cash', debit: 0, credit: 300 },
    { accountId: 'fixed', debit: 200, credit: 0 },
    { accountId: 'cash', debit: 0, credit: 200 },
  ];

  it('uses resolved cash accounts even when the report group is empty', () => {
    const accounts = cfAccounts.map(a => a.id === 'cash' ? { ...a, name: 'Bank BCA IDR', reportGroup: null } : a);
    const lines: JournalLineRecord[] = [
      { accountId: 'cash', debit: 666000, credit: 500000 },
      { accountId: 'revenue', debit: 0, credit: 666000 },
      { accountId: 'expense', debit: 500000, credit: 0 },
    ];
    const report = buildCashFlowStatement(accounts, [], lines, ['cash']);
    expect(report.summary.endingCash).toBe(166000);
    expect(report.summary.netCashChange).toBe(166000);
    expect(report.summary.reconciliationDifference).toBe(0);
    expect(report.sections.flatMap(section => section.rows).some(row => row.accountId === 'cash')).toBe(false);
  });

  it('classifies reviewed Indonesian depreciation, fixed assets and long-term loans', () => {
    const accounts: GlAccount[] = [
      { id: 'cash', name: 'Rekening', type: 'ASSET', isPostable: true, cashFlowClass: 'CASH' },
      { id: 'asset', name: 'Mesin', type: 'ASSET', isPostable: true, cashFlowClass: 'FIXED_ASSET' },
      { id: 'accum', name: 'Akumulasi Penyusutan', type: 'ASSET', normalSide: 'CREDIT', isPostable: true, cashFlowClass: 'ACCUMULATED_DEPRECIATION' },
      { id: 'dep', name: 'Beban Penyusutan', type: 'EXPENSE', isPostable: true, cashFlowClass: 'DEPRECIATION_EXPENSE' },
      { id: 'loan', name: 'Utang Bank Jangka Panjang', type: 'LIABILITY', normalSide: 'CREDIT', isPostable: true, cashFlowClass: 'LONG_TERM_LIABILITY' },
    ];
    const report = buildCashFlowStatement(accounts, [], [
      { accountId: 'cash', debit: 1000, credit: 600 },
      { accountId: 'loan', credit: 1000 },
      { accountId: 'asset', debit: 600 },
      { accountId: 'dep', debit: 100 },
      { accountId: 'accum', credit: 100 },
    ], ['cash']);
    expect(report.sections.map(section => section.subtotal)).toEqual([0, -600, 1000]);
    expect(report.summary).toMatchObject({ endingCash: 400, netCashChange: 400, reconciliationDifference: 0 });
  });

  it('self-reconciles: beginningCash + netCashChange === endingCash', () => {
    const report: CashFlowStatementReport = buildCashFlowStatement(cfAccounts, beginningLines, periodLines);

    expect(report.summary.beginningCash).toBe(1000);
    expect(report.summary.endingCash).toBe(1000);
    // Indirect-method sections tie exactly to the real cash movement.
    expect(report.summary.reconciliationDifference).toBe(0);
    expect(
      report.summary.beginningCash + report.summary.netCashChange,
    ).toBe(report.summary.endingCash);

    // No reconciling line is injected when the statement already ties.
    const operating = report.sections.find((s) => s.id === 'operating')!;
    expect(operating.rows.some((r) => r.accountId === 'reconciling-difference')).toBe(false);
  });

  it('surfaces a non-zero reconciling difference when an account is omitted (misclassified)', () => {
    // Drop the Fixed-asset account from the chart so its 200 outflow is never
    // classified into the investing section. The cash account itself is always
    // summed (the equipment purchase still credited cash), so ending cash is
    // unchanged at 1000 — but the indirect-method sections now overstate the
    // net change by 200, breaking the tie to actual cash movement.
    const missingFixed = cfAccounts.filter((a) => a.id !== 'fixed');
    const report = buildCashFlowStatement(missingFixed, beginningLines, periodLines);

    // Cash account net for the period is +500 - 300 - 200 = 0, so cash is flat.
    expect(report.summary.beginningCash).toBe(1000);
    expect(report.summary.endingCash).toBe(1000);
    // netCashChange = operating(200) + investing(0, the -200 was dropped) + financing(0) = 200.
    expect(report.summary.netCashChange).toBe(200);
    // beginningCash(1000) + netCashChange(200) - endingCash(1000) = 200.
    expect(report.summary.reconciliationDifference).toBe(200);

    // The reconciling line is appended to operating so the statement visually ties.
    const operating = report.sections.find((s) => s.id === 'operating')!;
    const reconcileRow = operating.rows.find((r) => r.accountId === 'reconciling-difference');
    expect(reconcileRow).toBeDefined();
    expect(reconcileRow!.amount).toBe(-200);

    // After the reconciling line, the three subtotals tie to ending - beginning (= 0).
    const totalSubtotals =
      report.sections.reduce((s, sec) => s + sec.subtotal, 0);
    expect(totalSubtotals).toBe(report.summary.endingCash - report.summary.beginningCash);
  });
});
