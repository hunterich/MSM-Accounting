import React, { useState } from 'react';
import Button from '@/src/components/UI/Button';
import PrintPreviewModal from '@/src/components/UI/PrintPreviewModal';
import { useAuthStore } from '@/src/stores/useAuthStore';
import type { Cart } from '../state/cart';
import type { PostSaleResult } from '../hooks/usePos';
import type { PosSaleBreakdown } from '@/lib/pos/pricing';
import { MoneyDecimal } from '@/lib/money-decimal';
import { t } from '../i18n/strings';

const fmt = (n: number) => n.toLocaleString('id-ID');
const fmtDelta = (n: number) => `${n < 0 ? '-' : '+'}${Math.abs(n).toLocaleString('id-ID')}`;

const ReceiptAmount = ({ label, amount, strong = false }: { label: string; amount: number; strong?: boolean }) => (
  <div data-print-row className={`flex justify-between gap-2 ${strong ? 'font-bold' : ''}`}>
    <span>{label}</span><span className="tabular-nums" data-print-number={amount}>{fmt(amount)}</span>
  </div>
);

export default function ReceiptView({ result, cart, lineTotals, breakdown, onNew }: {
  result: PostSaleResult; cart: Cart; lineTotals: readonly number[]; breakdown: PosSaleBreakdown; onNew: () => void;
}): React.ReactElement {
  const org = useAuthStore((s) => s.org) as { name?: string; legalName?: string; displayName?: string } | null;
  const user = useAuthStore((s) => s.user);
  const [soldAt] = useState(() => new Date());
  const [isPrintOpen, setIsPrintOpen] = useState(false);

  const storeName = org?.displayName ?? org?.legalName ?? org?.name ?? 'Apotek';
  const cashier = user?.fullName ?? user?.email ?? '';
  const invoiceNo = result.salesInvoiceId.slice(-8).toUpperCase();
  const cash = new MoneyDecimal(result.totalAmount).plus(result.change).toNumber();
  const dateStr = soldAt.toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });

  const lines = cart.lines.map((l, index) => ({
    qty: l.quantity,
    name: l.name,
    total: lineTotals[index],
    modifiers: l.modifiers,
    note: l.modifierNote,
  }));

  const receipt = (
    <>
        <div className="text-center font-semibold">{storeName}</div>
        <div className="text-center text-xs text-gray-500">{dateStr}</div>
        <div className="text-center text-xs text-gray-500">No: {invoiceNo}{cashier ? ` · ${cashier}` : ''}</div>
        <hr className="my-2" />
        {lines.map((l, i) => (
          <div key={i}>
            <ReceiptAmount label={`${l.qty}× ${l.name}`} amount={l.total} />
            {l.modifiers.map((m) => (
              <div key={m.optionId} data-print-row className="flex justify-between gap-2 pl-3 text-xs text-gray-500">
                <span>+ {m.optionName}</span>
                {m.priceDelta !== 0 && <span className="tabular-nums" data-print-number={m.priceDelta}>{fmtDelta(m.priceDelta)}</span>}
              </div>
            ))}
            {l.note && <div className="pl-3 text-xs italic text-gray-500">{l.note}</div>}
          </div>
        ))}
        <hr className="my-2" />
        <div className="text-gray-600">
          <ReceiptAmount label={t('checkout.subtotal')} amount={breakdown.subtotal} />
          {breakdown.serviceChargeNet > 0 && <ReceiptAmount label={t('checkout.serviceCharge')} amount={breakdown.serviceChargeNet} />}
          <ReceiptAmount label={t('checkout.ppn')} amount={breakdown.taxAmount} />
        </div>
        <ReceiptAmount label={t('checkout.total')} amount={result.totalAmount} strong />
        <ReceiptAmount label={t('tender.cash')} amount={cash} />
        <ReceiptAmount label={t('tender.change')} amount={result.change} />
    </>
  );

  return (
    <div className="min-h-screen bg-gray-100 p-6">
      <div className="mx-auto max-w-xs rounded-lg bg-white p-4 text-sm shadow">
        {receipt}
      </div>
      <div className="mx-auto mt-4 flex max-w-xs gap-2">
        <Button variant="secondary" className="flex-1" text={t('receipt.print')} onClick={() => setIsPrintOpen(true)} />
        <Button variant="primary" className="flex-1" text={t('receipt.newSale')} onClick={onNew} />
      </div>
      <PrintPreviewModal isOpen={isPrintOpen} onClose={() => setIsPrintOpen(false)} title={t('receipt.preview')}
        documentTitle={`Receipt_${invoiceNo}`} thermalReceipt>
        <div className="font-mono text-xs text-black">
          {receipt}
          <hr className="my-2 border-dashed" />
          <div className="text-center">{t('receipt.thanks')}</div>
        </div>
      </PrintPreviewModal>
    </div>
  );
}
