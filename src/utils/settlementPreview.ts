import { MoneyDecimal } from '@/lib/money-decimal';
import { MANUAL_FEE_KEYS, SETTLEMENT_INCOME_KEYS, type FeeRecording, type SettlementFeeKey } from './settlementMapping';

export interface SettlementPreviewOrder {
  netReleased: string | number;
  charges: Partial<Record<string, string | number>>;
}

/** Statement totals for the settlement preview, debit-positive (withheld = positive). */
export interface SettlementPreviewSummary {
  feeRecording: FeeRecording;
  /** Order amounts before deductions, as the statement implies (net + everything withheld). */
  orderAmount: string;
  /** The platform's own fees (commission, service, payment, ads, affiliate…), PPN included. */
  platformFees: string;
  /** Discounts, vouchers, shipping, rebates and PPh 22, net of income; always posted automatically. */
  otherCharges: string;
  /** Refunds on the statement; reconciled against linked credit notes. */
  refunds: string;
  netReleased: string;
  /** Manual fee recording: platform fees left in the settlement account for the user's journal. */
  feesToJournal: string;
}

const INCOME = new Set<string>(SETTLEMENT_INCOME_KEYS);

/** Whole-statement summary of what the settlement import will post. */
export function summarizeSettlement(orders: SettlementPreviewOrder[], feeRecording: FeeRecording): SettlementPreviewSummary {
  let platformFees = new MoneyDecimal(0);
  let otherCharges = new MoneyDecimal(0);
  let refunds = new MoneyDecimal(0);
  let netReleased = new MoneyDecimal(0);
  for (const order of orders) {
    netReleased = netReleased.plus(order.netReleased);
    for (const [key, value] of Object.entries(order.charges)) {
      if (value == null || value === '') continue;
      const amount = new MoneyDecimal(value);
      if (key === 'refund') refunds = refunds.plus(amount);
      else if (MANUAL_FEE_KEYS.has(key as SettlementFeeKey)) platformFees = platformFees.plus(amount);
      else otherCharges = INCOME.has(key) ? otherCharges.minus(amount) : otherCharges.plus(amount);
    }
  }
  return {
    feeRecording,
    orderAmount: netReleased.plus(platformFees).plus(otherCharges).plus(refunds).toFixed(2),
    platformFees: platformFees.toFixed(2),
    otherCharges: otherCharges.toFixed(2),
    refunds: refunds.toFixed(2),
    netReleased: netReleased.toFixed(2),
    feesToJournal: feeRecording === 'manual' ? platformFees.toFixed(2) : '0.00',
  };
}
