import React from 'react';
import { formatDateID, formatIDRFixed } from '../../utils/formatters';
import { renderEmptyReport, type ReportResultProps } from './reportResultHelpers';
import type { StockCardData, StockMovementData, StockValuationData } from './reportTypes';

const qtyText = (value: number) => Number(value).toLocaleString('id-ID', { maximumFractionDigits: 4 });

export default function InventoryReportResult({ activeReport, categoryNameById }: ReportResultProps): React.ReactNode {
  const { report, data } = activeReport;
  if (report.id === 'stock-movement') {
    const smData = data as StockMovementData;
    const smRows = smData.rows || [];
    if (!smRows.length) return renderEmptyReport('No stock movement data found for the selected period.');
    return (
      <div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-blue-50">
              <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">SKU</th>
              <th className="p-3 text-left font-semibold border border-neutral-300">Item Name</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Opening Qty</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Opening Value</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">In</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Out</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Closing Qty</th>
              <th className="p-3 text-right font-semibold border border-neutral-300">Closing Value</th>
            </tr>
          </thead>
          <tbody>
            {smRows.map((row) => (
              <tr key={row.itemId} className="hover:bg-neutral-50">
                <td className="p-3 border border-neutral-200 font-mono text-xs">{row.sku}</td>
                <td className="p-3 border border-neutral-200">{row.itemName}</td>
                <td className="p-3 border border-neutral-200 text-right">{Number(row.openingBalance).toFixed(2)}</td>
                <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.openingValue)}</td>
                <td className="p-3 border border-neutral-200 text-right text-success-700">{Number(row.totalIn).toFixed(2)}</td>
                <td className="p-3 border border-neutral-200 text-right text-danger-600">{Number(row.totalOut).toFixed(2)}</td>
                <td className="p-3 border border-neutral-200 text-right font-medium">{Number(row.closingBalance).toFixed(2)}</td>
                <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.closingValue)}</td>
              </tr>
            ))}
          </tbody>
          {smData.totals && (
            <tfoot>
              <tr className="bg-neutral-50 font-semibold">
                <td className="p-3 border border-neutral-300 text-right" colSpan={3}>Total Value</td>
                <td className="p-3 border border-neutral-300 text-right">{formatIDRFixed(smData.totals.openingValue)}</td>
                <td className="p-3 border border-neutral-300" colSpan={3} />
                <td className="p-3 border border-neutral-300 text-right text-primary-700">{formatIDRFixed(smData.totals.closingValue)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    );
  }

  if (report.id === 'stock-card') {
    const card = data as StockCardData;
    if (!card?.item) return renderEmptyReport('Pick an item to see its stock card.');
    const rows = card.rows || [];
    const cell = 'p-2.5 border border-neutral-200';
    const head = 'p-2.5 font-semibold border border-neutral-300';
    return (
      <div>
        <div className="mb-3 text-sm">
          <span className="font-mono text-xs">{card.item.sku}</span>
          <span className="mx-2 text-neutral-400">·</span>
          {card.item.isActive === false && <span className="mr-2 rounded border border-warning-300 bg-warning-50 px-1.5 py-0.5 text-xs font-medium text-warning-800">Inactive</span>}
          <span className="font-medium">{card.item.name}</span>
          <span className="ml-2 text-neutral-500">({card.item.unit})</span>
        </div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-blue-50">
              <th className={`${head} text-left w-[100px]`}>Date</th>
              <th className={`${head} text-left`}>Type</th>
              <th className={`${head} text-left`}>Document</th>
              <th className={`${head} text-left`}>Customer / Vendor / Note</th>
              <th className={`${head} text-right w-[80px]`}>In</th>
              <th className={`${head} text-right w-[80px]`}>Out</th>
              <th className={`${head} text-right`}>Unit Cost</th>
              <th className={`${head} text-right`}>Value</th>
              <th className={`${head} text-right w-[90px]`}>Balance Qty</th>
              <th className={`${head} text-right`}>Balance Value</th>
            </tr>
          </thead>
          <tbody>
            <tr className="bg-neutral-50 font-medium">
              <td className={cell}>{formatDateID(String(activeReport.dateFrom ?? activeReport.params.dateFrom ?? ''))}</td>
              <td className={cell} colSpan={7}>Opening balance</td>
              <td className={`${cell} text-right`}>{qtyText(card.opening.qty)}</td>
              <td className={`${cell} text-right`}>{formatIDRFixed(card.opening.value)}</td>
            </tr>
            {rows.length === 0 && (
              <tr><td className={`${cell} text-center text-neutral-500`} colSpan={10}>No stock movement for this item in the selected period.</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row.id} className="hover:bg-neutral-50">
                <td className={cell}>{formatDateID(row.date)}</td>
                <td className={cell}>{row.typeLabel}</td>
                <td className={`${cell} font-mono text-xs`}>{row.documentNumber ?? '—'}</td>
                <td className={`${cell} text-neutral-600`}>{row.party ?? ''}{row.warehouseName ? <span className="text-neutral-400"> · {row.warehouseName}</span> : null}</td>
                <td className={`${cell} text-right text-success-700`}>{row.qtyIn ? qtyText(row.qtyIn) : ''}</td>
                <td className={`${cell} text-right text-danger-600`}>{row.qtyOut ? qtyText(row.qtyOut) : ''}</td>
                <td className={`${cell} text-right`}>{formatIDRFixed(row.unitCost)}</td>
                <td className={`${cell} text-right`}>{formatIDRFixed(row.valueChange)}</td>
                <td className={`${cell} text-right font-medium`}>{qtyText(row.balanceQty)}</td>
                <td className={`${cell} text-right font-medium`}>{formatIDRFixed(row.balanceValue)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-neutral-50 font-semibold">
              <td className="p-2.5 border border-neutral-300 text-right" colSpan={4}>Closing balance</td>
              <td className="p-2.5 border border-neutral-300 text-right text-success-700">{qtyText(card.totals.qtyIn)}</td>
              <td className="p-2.5 border border-neutral-300 text-right text-danger-600">{qtyText(card.totals.qtyOut)}</td>
              <td className="p-2.5 border border-neutral-300" />
              <td className="p-2.5 border border-neutral-300 text-right">{formatIDRFixed(card.totals.valueChange)}</td>
              <td className="p-2.5 border border-neutral-300 text-right">{qtyText(card.closing.qty)}</td>
              <td className="p-2.5 border border-neutral-300 text-right text-primary-700">{formatIDRFixed(card.closing.value)}</td>
            </tr>
          </tfoot>
        </table>
        {card.truncated && (
          <p className="mt-2 text-sm text-warning-800">Showing the first {rows.length.toLocaleString('id-ID')} movements. The closing balance covers the whole period; pick a shorter period to list every movement.</p>
        )}
      </div>
    );
  }

  if (report.id === 'stock-valuation') {
    const valData = data as StockValuationData;
    const valRows = valData.items || [];
    if (!valRows.length) return renderEmptyReport('No inventory on hand for the selected filters.');
    const totalValue = valData.summary?.totalValue
      ?? valRows.reduce((s, r) => s + r.totalValue, 0);
    return (
      <div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-blue-50">
              <th className="p-3 text-left font-semibold border border-neutral-300 w-[140px]">SKU</th>
              <th className="p-3 text-left font-semibold border border-neutral-300">Item Name</th>
              <th className="p-3 text-left font-semibold border border-neutral-300 w-[160px]">Category</th>
              <th className="p-3 text-right font-semibold border border-neutral-300 w-[120px]">Qty on Hand</th>
              <th className="p-3 text-right font-semibold border border-neutral-300 w-[160px]">Avg Unit Cost</th>
              <th className="p-3 text-right font-semibold border border-neutral-300 w-[180px]">Total Value</th>
            </tr>
          </thead>
          <tbody>
            {valRows.map((row) => (
              <tr key={row.itemId} className="hover:bg-neutral-50">
                <td className="p-3 border border-neutral-200 font-mono text-xs">{row.sku}</td>
                <td className="p-3 border border-neutral-200">
                  {row.isActive === false && <span className="mr-2 rounded border border-warning-300 bg-warning-50 px-1.5 py-0.5 text-xs font-medium text-warning-800">Inactive</span>}
                  {row.name}
                </td>
                <td className="p-3 border border-neutral-200 text-neutral-600">
                  {(row.categoryId && categoryNameById.get(row.categoryId)) || '—'}
                </td>
                <td className="p-3 border border-neutral-200 text-right">{Number(row.totalQty).toLocaleString('id-ID')}</td>
                <td className="p-3 border border-neutral-200 text-right">{formatIDRFixed(row.avgCost)}</td>
                <td className="p-3 border border-neutral-200 text-right font-medium">{formatIDRFixed(row.totalValue)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-neutral-50 font-semibold">
              <td className="p-3 border border-neutral-300 text-right" colSpan={5}>Total Inventory Value</td>
              <td className="p-3 border border-neutral-300 text-right text-primary-700">{formatIDRFixed(totalValue)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }
  return null;
}
