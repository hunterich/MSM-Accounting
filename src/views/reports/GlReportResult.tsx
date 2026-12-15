import React from 'react';
import { formatDateID, formatIDRFixed } from '../../utils/formatters';
import { renderEmptyReport, type ReportResultProps } from './reportResultHelpers';
import type {
  AccountLedgerRow,
  BalanceSheetMultiSection,
  BalanceSheetMultiSummary,
  BalanceSheetSection,
  BalanceSheetSummary,
  CashFlowStatementSection,
  CashFlowStatementSummary,
  PLComparativeSection,
  PLComparativeSummary,
  PLSection,
  PLSummary,
  TrialBalanceRow,
  TrialBalanceSummary,
} from './reportTypes';

// Half a cent, the same tolerance the cash flow reconciliation uses.
const BALANCE_TOLERANCE = 0.005;
const isOutOfBalance = (left: number | undefined, right: number | undefined) =>
  Math.abs((left || 0) - (right || 0)) > BALANCE_TOLERANCE;

function OutOfBalanceWarning({ title, left, right, leftLabel, rightLabel }: {
  title: string; left: number; right: number; leftLabel: string; rightLabel: string;
}) {
  return (
    <div role="alert" className="mb-4 rounded-md border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700">
      <div className="font-semibold">{title}</div>
      <div className="mt-1">
        {leftLabel} {formatIDRFixed(left || 0)} vs {rightLabel} {formatIDRFixed(right || 0)} — difference {formatIDRFixed((left || 0) - (right || 0))}.
        {' '}Some journal lines may not be reaching this report; check the chart of accounts and recent journals.
      </div>
    </div>
  );
}

export default function GlReportResult({ activeReport }: ReportResultProps): React.ReactNode {
  const { report, data } = activeReport;
  if (report.id === 'trial-balance') {
    const tbData = data as { rows: TrialBalanceRow[]; summary: TrialBalanceSummary };
    if (!tbData.rows.length) return renderEmptyReport('No general ledger balances found for the selected date.');

    const { summary } = tbData;
    return (
      <div>
        {isOutOfBalance(summary.totalDebit, summary.totalCredit) ? (
          <OutOfBalanceWarning title="Trial Balance is out of balance"
            leftLabel="Total debit" left={summary.totalDebit} rightLabel="total credit" right={summary.totalCredit} />
        ) : isOutOfBalance(summary.endingDebit, summary.endingCredit) ? (
          <OutOfBalanceWarning title="Trial Balance is out of balance"
            leftLabel="Ending debit" left={summary.endingDebit} rightLabel="ending credit" right={summary.endingCredit} />
        ) : null}
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-blue-50">
              <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">Code</th>
              <th className="p-3 text-left font-semibold border border-neutral-300">Account Name</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Total Debit</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Total Credit</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Ending Debit</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Ending Credit</th>
            </tr>
          </thead>
          <tbody>
            {tbData.rows.map((row) => (
              <tr key={row.accountId} className="hover:bg-neutral-50">
                <td className="p-3 border border-neutral-200 font-mono text-xs">{row.accountCode}</td>
                <td className="p-3 border border-neutral-200">{row.accountName}</td>
                <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.totalDebit)}</td>
                <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.totalCredit)}</td>
                <td className="p-3 border border-neutral-200 text-right font-medium">{row.endingDebit ? formatIDRFixed(row.endingDebit) : '—'}</td>
                <td className="p-3 border border-neutral-200 text-right font-medium">{row.endingCredit ? formatIDRFixed(row.endingCredit) : '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-blue-50 font-bold">
              <td colSpan={2} className="p-3 border border-neutral-300">Total</td>
              <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(tbData.summary.totalDebit || 0)}</td>
              <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(tbData.summary.totalCredit || 0)}</td>
              <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(tbData.summary.endingDebit || 0)}</td>
              <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(tbData.summary.endingCredit || 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  if (report.id === 'profit-loss') {
    const plData = data as { sections: PLSection[]; summary: PLSummary };
    const sections = plData.sections || [];
    const summary = plData.summary;
    const hasRows = sections.some((section) => section.rows.length > 0);
    if (!hasRows) return renderEmptyReport('No revenue or expense activity found for the selected period.');
    // Gross-profit layout (#241); an older two-section response falls back to totals only.
    const layered = summary.grossProfit !== undefined;
    const resultAfter: Record<string, { label: string; amount: number | undefined }> = {
      COGS: { label: 'Gross Profit', amount: summary.grossProfit },
      EXPENSE: { label: 'Operating Profit', amount: summary.operatingProfit },
    };

    return (
      <div className="space-y-6">
        {sections.filter((section) => section.rows.length > 0 || (layered && section.id === 'COGS')).map((section) => (
          <div key={section.id}>
            <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">{section.label}</div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-blue-50">
                  <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">Code</th>
                  <th className="p-3 text-left font-semibold border border-neutral-300">Account Name</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300 w-[220px]">Amount</th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row) => (
                  <tr key={row.accountId} className="hover:bg-neutral-50">
                    <td className="p-3 border border-neutral-200 font-mono text-xs">{row.accountCode}</td>
                    <td className="p-3 border border-neutral-200">{row.accountName}</td>
                    <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-blue-50 font-bold">
                  <td colSpan={2} className="p-3 border border-neutral-300">Subtotal {section.label}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.total || 0)}</td>
                </tr>
                {layered && resultAfter[section.id] && (
                  <tr className="bg-neutral-100 font-bold">
                    <td colSpan={2} className="p-3 border border-neutral-300">{resultAfter[section.id].label}</td>
                    <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(resultAfter[section.id].amount || 0)}</td>
                  </tr>
                )}
              </tfoot>
            </table>
          </div>
        ))}

        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
          {(layered ? [
            ['Net Sales', summary.netSales],
            ['Cost of Goods Sold', summary.costOfGoodsSold],
            ['Gross Profit', summary.grossProfit],
            ['Operating Expenses', summary.operatingExpenses],
            ['Operating Profit', summary.operatingProfit],
            ['Other Income', summary.otherIncome],
            ['Other Expenses', summary.otherExpenses],
          ] : [
            ['Total Revenue', summary.totalRevenue],
            ['Total Expenses', summary.totalExpense],
          ] as Array<[string, number | undefined]>).map(([label, amount], index) => (
            <div key={label} className={`${index ? 'mt-2 ' : ''}flex items-center justify-between text-sm`}>
              <span className="text-neutral-600">{label}</span>
              <span className="font-semibold">{formatIDRFixed(amount || 0)}</span>
            </div>
          ))}
          <div className="mt-3 border-t border-neutral-200 pt-3 flex items-center justify-between">
            <span className="font-semibold text-neutral-900">{layered ? 'Net Profit' : 'Net Income'}</span>
            <span className="font-bold text-primary-700">{formatIDRFixed(summary.netIncome || 0)}</span>
          </div>
        </div>
      </div>
    );
  }

  if (report.id === 'balance-sheet') {
    const bsData = data as { sections: BalanceSheetSection[]; summary: BalanceSheetSummary };
    const sections = bsData.sections || [];
    const hasRows = sections.some((section) => section.rows.length > 0);
    if (!hasRows) return renderEmptyReport('No balance sheet balances found for the selected date.');

    return (
      <div className="space-y-6">
        {isOutOfBalance(bsData.summary.totalAssets, bsData.summary.totalLiabilitiesAndEquity) ? (
          <OutOfBalanceWarning title="Balance Sheet does not balance"
            leftLabel="Total assets" left={bsData.summary.totalAssets}
            rightLabel="liabilities + equity" right={bsData.summary.totalLiabilitiesAndEquity} />
        ) : null}
        {sections.map((section) => (
          <div key={section.id}>
            <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">{section.label}</div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-blue-50">
                  <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">Code</th>
                  <th className="p-3 text-left font-semibold border border-neutral-300">Account Name</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300 w-[220px]">Balance</th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row) => (
                  <tr key={row.accountId} className="hover:bg-neutral-50">
                    <td className="p-3 border border-neutral-200 font-mono text-xs">{row.accountCode || '—'}</td>
                    <td className="p-3 border border-neutral-200">{row.accountName}</td>
                    <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-blue-50 font-bold">
                  <td colSpan={2} className="p-3 border border-neutral-300">Subtotal {section.label}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.total || 0)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ))}

        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Assets</span>
            <span className="font-semibold">{formatIDRFixed(bsData.summary.totalAssets || 0)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Liabilities</span>
            <span className="font-semibold">{formatIDRFixed(bsData.summary.totalLiabilities || 0)}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Equity</span>
            <span className="font-semibold">{formatIDRFixed(bsData.summary.totalEquity || 0)}</span>
          </div>
          <div className="mt-3 border-t border-neutral-200 pt-3 flex items-center justify-between">
            <span className="font-semibold text-neutral-900">Total Liabilities + Equity</span>
            <span className="font-bold text-primary-700">{formatIDRFixed(bsData.summary.totalLiabilitiesAndEquity || 0)}</span>
          </div>
        </div>
      </div>
    );
  }

  if (report.id === 'balance-sheet-multi-period') {
    const bsmData = data as { sections: BalanceSheetMultiSection[]; summary: BalanceSheetMultiSummary };
    const sections = bsmData.sections || [];
    const hasRows = sections.some((section) => section.rows.length > 0);
    if (!hasRows) return renderEmptyReport('No balance sheet balances found for the selected comparison dates.');
    const periodTotals = (totals: BalanceSheetMultiSummary['current'] | undefined) => ({
      assets: totals?.totalAssets || 0,
      liabilitiesAndEquity: (totals?.totalLiabilities || 0) + (totals?.totalEquity || 0),
    });
    const unbalancedPeriods = ([['Current period', bsmData.summary?.current], ['Compare period', bsmData.summary?.compare]] as const)
      .map(([label, totals]) => ({ label, ...periodTotals(totals) }))
      .filter((period) => isOutOfBalance(period.assets, period.liabilitiesAndEquity));

    return (
      <div className="space-y-6">
        {unbalancedPeriods.map((period) => (
          <OutOfBalanceWarning key={period.label} title={`Balance Sheet does not balance (${period.label.toLowerCase()})`}
            leftLabel="Total assets" left={period.assets}
            rightLabel="liabilities + equity" right={period.liabilitiesAndEquity} />
        ))}
        {sections.map((section) => (
          <div key={section.id}>
            <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">{section.label}</div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-blue-50">
                  <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">Code</th>
                  <th className="p-3 text-left font-semibold border border-neutral-300">Account Name</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300">Current Period</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300">Compare Period</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300">Variance</th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row) => (
                  <tr key={row.accountId} className="hover:bg-neutral-50">
                    <td className="p-3 border border-neutral-200 font-mono text-xs">{row.accountCode || '—'}</td>
                    <td className="p-3 border border-neutral-200">{row.accountName}</td>
                    <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.currentAmount)}</td>
                    <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.compareAmount)}</td>
                    <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.variance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-blue-50 font-bold">
                  <td colSpan={2} className="p-3 border border-neutral-300">Subtotal {section.label}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.totalCurrent || 0)}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.totalCompare || 0)}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.totalVariance || 0)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ))}

        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Assets</span>
            <span className="font-semibold">{formatIDRFixed(bsmData.summary.current.totalAssets || 0)} vs {formatIDRFixed(bsmData.summary.compare.totalAssets || 0)}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Liabilities</span>
            <span className="font-semibold">{formatIDRFixed(bsmData.summary.current.totalLiabilities || 0)} vs {formatIDRFixed(bsmData.summary.compare.totalLiabilities || 0)}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Equity</span>
            <span className="font-semibold">{formatIDRFixed(bsmData.summary.current.totalEquity || 0)} vs {formatIDRFixed(bsmData.summary.compare.totalEquity || 0)}</span>
          </div>
          <div className="border-t border-neutral-200 pt-3 flex items-center justify-between">
            <span className="font-semibold text-neutral-900">Assets Variance</span>
            <span className="font-bold text-primary-700">{formatIDRFixed(bsmData.summary.variance.totalAssets || 0)}</span>
          </div>
        </div>
      </div>
    );
  }

  if (report.id === 'profit-loss-multi-period') {
    const plcData = data as { sections: PLComparativeSection[]; summary: PLComparativeSummary };
    const sections = plcData.sections || [];
    const hasRows = sections.some((s) => s.rows.length > 0);
    if (!hasRows) return renderEmptyReport('Tidak ada data laba rugi untuk periode yang dipilih.');

    const varianceColor = (v: number) => v > 0 ? 'text-success-700' : v < 0 ? 'text-danger-600' : '';

    return (
      <div className="space-y-6">
        {sections.map((section) => (
          <div key={section.id}>
            <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">{section.label}</div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-blue-50">
                  <th className="p-3 text-left font-semibold border border-neutral-300 w-[100px]">Code</th>
                  <th className="p-3 text-left font-semibold border border-neutral-300">Account</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300">Periode Ini</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300">Periode Pembanding</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300">Variance (Rp)</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300 w-[100px]">Variance (%)</th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row, i) => (
                  <tr key={i} className="hover:bg-neutral-50">
                    <td className="p-3 border border-neutral-200 font-mono text-xs">{row.code}</td>
                    <td className="p-3 border border-neutral-200">{row.name}</td>
                    <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.currentAmount)}</td>
                    <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.compareAmount)}</td>
                    <td className={`p-3 border border-neutral-200 text-right font-medium ${varianceColor(row.variance)}`}>{formatIDRFixed(row.variance)}</td>
                    <td className={`p-3 border border-neutral-200 text-right ${varianceColor(row.variancePct)}`}>{row.variancePct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-blue-50 font-bold">
                  <td colSpan={2} className="p-3 border border-neutral-300">Subtotal {section.label}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.subtotal.current || 0)}</td>
                  <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(section.subtotal.compare || 0)}</td>
                  <td className={`p-3 border border-neutral-300 text-right ${varianceColor(section.subtotal.variance)}`}>{formatIDRFixed(section.subtotal.variance || 0)}</td>
                  <td className={`p-3 border border-neutral-300 text-right ${varianceColor(section.subtotal.variancePct)}`}>{(section.subtotal.variancePct || 0).toFixed(1)}%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ))}

        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Pendapatan</span>
            <span className="font-semibold">{formatIDRFixed(plcData.summary.currentRevenue || 0)} vs {formatIDRFixed(plcData.summary.compareRevenue || 0)}</span>
          </div>
          {plcData.summary.currentGrossProfit !== undefined && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-neutral-600">Laba Kotor</span>
              <span className="font-semibold">{formatIDRFixed(plcData.summary.currentGrossProfit || 0)} vs {formatIDRFixed(plcData.summary.compareGrossProfit || 0)}</span>
            </div>
          )}
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Total Biaya</span>
            <span className="font-semibold">{formatIDRFixed(plcData.summary.currentExpenses || 0)} vs {formatIDRFixed(plcData.summary.compareExpenses || 0)}</span>
          </div>
          <div className="border-t border-neutral-200 pt-3 flex items-center justify-between">
            <span className="font-semibold text-neutral-900">Laba Bersih</span>
            <span className={`font-bold ${varianceColor(plcData.summary.netIncomeVariance)}`}>
              {formatIDRFixed(plcData.summary.currentNetIncome || 0)} vs {formatIDRFixed(plcData.summary.compareNetIncome || 0)}
              {' '}({(plcData.summary.netIncomeVariancePct || 0).toFixed(1)}%)
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (report.id === 'account-ledger') {
    const alData = data as {
      accountCode: string; accountName: string; accountType: string;
      openingBalance: number; rows: AccountLedgerRow[]; closingBalance: number;
    };
    const alRows = alData.rows || [];

    return (
      <div>
        <div className="mb-4 rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
          <div className="text-sm font-semibold text-neutral-900">{alData.accountCode} - {alData.accountName}</div>
          <div className="text-xs text-neutral-500 mt-0.5">Tipe: {alData.accountType}</div>
        </div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-blue-50">
              <th className="p-3 text-left font-semibold border border-neutral-300 w-[120px]">Tanggal</th>
              <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">No. Jurnal</th>
              <th className="p-3 text-left font-semibold border border-neutral-300">Keterangan</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Debit</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Kredit</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Saldo</th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-neutral-50 font-medium">
              <td colSpan={5} className="p-3 border border-neutral-200 text-neutral-600">Saldo Awal</td>
              <td className="p-3 border border-neutral-200 text-right font-semibold">{formatIDRFixed(alData.openingBalance || 0)}</td>
            </tr>
            {alRows.map((row, i) => (
              <tr key={i} className="hover:bg-neutral-50">
                <td className="p-3 border border-neutral-200">{formatDateID(row.date)}</td>
                <td className="p-3 border border-neutral-200 font-mono text-xs">{row.entryNo}</td>
                <td className="p-3 border border-neutral-200">{row.description}</td>
                <td className="p-3 border border-neutral-200 text-right">{row.debit ? formatIDRFixed(row.debit) : '—'}</td>
                <td className="p-3 border border-neutral-200 text-right">{row.credit ? formatIDRFixed(row.credit) : '—'}</td>
                <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.runningBalance)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-blue-50 font-bold">
              <td colSpan={5} className="p-3 border border-neutral-300">Saldo Akhir</td>
              <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(alData.closingBalance || 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  if (report.id === 'cash-flow-statement') {
    const cfsData = data as { sections: CashFlowStatementSection[]; summary: CashFlowStatementSummary; cashClassificationWarning?: boolean; balanceSheetCash?: number; balanceSheetDifference?: number; unreviewedAccounts?: { id: string; code: string; name: string }[]; accumulatedDepreciationActivity?: boolean };
    const sections = cfsData.sections || [];
    const hasRows = sections.some((s) => s.rows.length > 0);
    if (!hasRows) return renderEmptyReport('Tidak ada data arus kas untuk periode yang dipilih.');

    return (
      <div className="space-y-6">
        <p className="text-sm text-neutral-600">Tinjau transaksi nonkas, pelepasan aset, dan reklasifikasi sebelum menggunakan rincian aktivitas investasi dan pendanaan.</p>
        {cfsData.cashClassificationWarning && <div role="alert" className="rounded-md bg-danger-50 p-3 text-danger-700">Tidak ada akun kas atau bank yang teridentifikasi. Periksa pengaturan akun dan klasifikasi sebelum menggunakan laporan ini.</div>}
        {!!cfsData.unreviewedAccounts?.length && <div role="alert" className="rounded-md bg-warning-50 p-3 text-warning-700">Klasifikasi arus kas belum ditinjau untuk akun berikut: {cfsData.unreviewedAccounts.map(account => `${account.code} ${account.name}`).join(', ')}. Tinjau di Daftar Akun; angka dapat berubah.</div>}
        {cfsData.accumulatedDepreciationActivity && <div className="rounded-md bg-warning-50 p-3 text-warning-700">Tinjau mutasi akumulasi penyusutan, termasuk pelepasan aset dan transaksi nonkas. Laporan ini tidak dapat memisahkan semua transaksi tersebut secara otomatis.</div>}
        {Math.abs(cfsData.balanceSheetDifference || 0) > 0.005 && <div role="alert" className="rounded-md bg-danger-50 p-3 text-danger-700">Kas akhir berbeda dari Neraca sebesar {formatIDRFixed(cfsData.balanceSheetDifference || 0)}. Tinjau jurnal dan klasifikasi akun.</div>}
        {sections.map((section) => (
          <div key={section.id}>
            <div className="mb-2 text-sm font-semibold uppercase tracking-wide text-neutral-500">{section.label}</div>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-blue-50">
                  <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">Code</th>
                  <th className="p-3 text-left font-semibold border border-neutral-300">Akun</th>
                  <th className="p-3 text-right font-semibold border border-neutral-300 w-[220px]">Jumlah</th>
                </tr>
              </thead>
              <tbody>
                {section.rows.map((row, i) => (
                  <tr key={i} className="hover:bg-neutral-50">
                    <td className="p-3 border border-neutral-200 font-mono text-xs">{row.accountCode}</td>
                    <td className="p-3 border border-neutral-200">{row.accountName}</td>
                    <td className={`p-3 border border-neutral-200 text-right font-medium ${row.amount >= 0 ? 'text-success-700' : 'text-danger-600'}`}>
                      {formatIDRFixed(row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-blue-50 font-bold">
                  <td colSpan={2} className="p-3 border border-neutral-300">Subtotal {section.label}</td>
                  <td className={`p-3 border border-neutral-300 text-right ${section.subtotal >= 0 ? 'text-success-700' : 'text-danger-600'}`}>
                    {formatIDRFixed(section.subtotal || 0)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ))}

        <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Perubahan Kas Bersih</span>
            <span className={`font-semibold ${(cfsData.summary.netCashChange || 0) >= 0 ? 'text-success-700' : 'text-danger-600'}`}>
              {formatIDRFixed(cfsData.summary.netCashChange || 0)}
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-600">Kas Awal Periode</span>
            <span className="font-semibold">{formatIDRFixed(cfsData.summary.beginningCash || 0)}</span>
          </div>
          {Math.abs(cfsData.summary.reconciliationDifference || 0) > 0.005 && (
            <div className="flex items-center justify-between text-sm rounded-md bg-danger-50 px-2 py-1.5">
              <span className="font-medium text-danger-700">Selisih Belum Terjelaskan</span>
              <span className="font-semibold text-danger-700">{formatIDRFixed(cfsData.summary.reconciliationDifference || 0)}</span>
            </div>
          )}
          <div className="border-t border-neutral-200 pt-3 flex items-center justify-between">
            <span className="font-semibold text-neutral-900">Kas Akhir Periode</span>
            <span className="font-bold text-primary-700">{formatIDRFixed(cfsData.summary.endingCash || 0)}</span>
          </div>
        </div>
      </div>
    );
  }
  return null;
}
