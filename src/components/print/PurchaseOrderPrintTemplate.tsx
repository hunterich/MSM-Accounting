import React from 'react';
import { formatIDRFixed } from '../../utils/formatters';
import {
    CompanyBlock, Letterhead, DocumentFooter, SignatureBlock,
    pageStyle, cellStyle, cellRightStyle, titleStyle, tableHeadCellStyle, PurchasePrintTotals,
    DEFAULT_PRINT_OPTIONS, type PrintOptions,
} from './printShared';
import type { DocTotals } from '../documents/types';

const formatLongDate = (value: string | null | undefined): string => {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    }).format(date);
};

const toNumber = (value: unknown): number => {
    const num = Number(value || 0);
    return Number.isFinite(num) ? num : 0;
};

interface RawLineItem {
    id?: string;
    description?: string;
    qty?: number | string;
    quantity?: number | string;
    unit?: string;
    price?: number | string;
    lineTotal?: number | string | null;
    [key: string]: unknown;
}

interface NormalizedLine {
    id: string;
    no: number;
    description: string;
    qty: number;
    unit: string;
    price: number;
    total: number;
}

const normalizeLine = (line: RawLineItem, index: number): NormalizedLine => {
    const qty = toNumber(line.qty ?? line.quantity);
    const unit = line.unit || 'PCS';
    const price = toNumber(line.price);
    const total = line.lineTotal == null ? qty * price : toNumber(line.lineTotal);

    return {
        id: line.id || `${line.description || 'item'}-${index + 1}`,
        no: index + 1,
        description: line.description || '-',
        qty,
        unit,
        price,
        total,
    };
};

interface PurchaseOrderRecord {
    id?: string;
    date?: string;
    expectedDate?: string;
    status?: string;
    amount?: number | string;
    notes?: string;
    [key: string]: unknown;
}

interface CompanyInfo {
    companyName?: string;
    address?: string;
    phone?: string;
    email?: string;
    npwp?: string;
    [key: string]: unknown;
}

interface PurchaseOrderPrintTemplateProps {
    purchaseOrder?: PurchaseOrderRecord | null;
    lineItems?: RawLineItem[];
    vendorName?: string;
    totals?: DocTotals;
    company?: CompanyInfo;
    options?: PrintOptions;
}

const PurchaseOrderPrintTemplate: React.FC<PurchaseOrderPrintTemplateProps> = ({ purchaseOrder, lineItems = [], vendorName = '-', totals, company = {}, options = DEFAULT_PRINT_OPTIONS }) => {
    if (!purchaseOrder) {
        return <div className="print-template" style={pageStyle(options)}>No purchase order selected.</div>;
    }

    const rows = lineItems.map(normalizeLine);
    const subtotal = rows.reduce((sum, row) => sum + row.total, 0);
    const totalAmount = totals?.grandTotal ?? toNumber(purchaseOrder.amount ?? subtotal);
    const showUnit = options.showUnitColumn;
    const colSpan = 4 + (showUnit ? 1 : 0);

    return (
        <div className="print-template" style={pageStyle(options)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
                <CompanyBlock company={company} showLogo={options.showLogo} />
                <div style={{ textAlign: 'right' }}>
                    <h2 style={titleStyle(options)}>PURCHASE ORDER</h2>
                </div>
            </div>
            <Letterhead options={options} />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', border: '1px solid #d1d5db', marginBottom: '14px' }}>
                <div style={{ padding: '10px', borderRight: '1px solid #d1d5db' }}>
                    <div style={{ fontWeight: 600, marginBottom: '6px' }}>Vendor:</div>
                    <div>{vendorName}</div>
                </div>
                <div style={{ padding: '10px' }}>
                    <div><strong>PO #:</strong> {purchaseOrder.id}</div>
                    <div><strong>Date:</strong> {formatLongDate(purchaseOrder.date)}</div>
                    <div><strong>Expected:</strong> {formatLongDate(purchaseOrder.expectedDate)}</div>
                    <div><strong>Status:</strong> {purchaseOrder.status || '-'}</div>
                </div>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '14px' }}>
                <thead>
                    <tr>
                        <th style={tableHeadCellStyle(options, 'left')}>#</th>
                        <th style={tableHeadCellStyle(options, 'left')}>Description</th>
                        <th style={tableHeadCellStyle(options, 'right')}>Qty</th>
                        {showUnit ? <th style={tableHeadCellStyle(options, 'left')}>Unit</th> : null}
                        <th style={tableHeadCellStyle(options, 'right')}>Price</th>
                        <th style={tableHeadCellStyle(options, 'right')}>Total</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.length === 0 ? (
                        <tr>
                            <td colSpan={colSpan} style={{ ...cellStyle(options), textAlign: 'center', padding: '10px' }}>No line items.</td>
                        </tr>
                    ) : rows.map((row) => (
                        <tr key={row.id}>
                            <td data-print-number={row.no} style={cellStyle(options)}>{row.no}</td>
                            <td style={cellStyle(options)}>{row.description}</td>
                            <td data-print-number={row.qty} style={cellRightStyle(options)}>{row.qty}</td>
                            {showUnit ? <td style={cellStyle(options)}>{row.unit}</td> : null}
                            <td data-print-number={row.price} style={cellRightStyle(options)}>{formatIDRFixed(row.price)}</td>
                            <td data-print-number={row.total} style={cellRightStyle(options)}>{formatIDRFixed(row.total)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            <PurchasePrintTotals amount={totalAmount} totals={totals} options={options} />

            <div style={{ borderTop: '1px solid #d1d5db', paddingTop: '10px' }}>
                <strong>Notes:</strong> {purchaseOrder.notes || '-'}
            </div>

            <DocumentFooter options={options} />
            <SignatureBlock options={options} />
        </div>
    );
};

export default PurchaseOrderPrintTemplate;
