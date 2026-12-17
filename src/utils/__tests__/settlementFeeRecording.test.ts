import { describe, expect, it } from 'vitest';
import {
  FEE_ONLY_ACCOUNT_FIELDS, KEY_TO_SLOT, MANUAL_FEE_KEYS, PPN_BEARING_FEE_KEYS, feeRecordingOf, isManualFee,
  type SettlementFeeKey,
} from '../settlementMapping';
import { summarizeSettlement } from '../settlementPreview';

describe('fee recording (#222)', () => {
  it('defaults to automatic and reads manual only when chosen', () => {
    expect(feeRecordingOf(null)).toBe('automatic');
    expect(feeRecordingOf({})).toBe('automatic');
    expect(feeRecordingOf({ feeRecording: 'something' })).toBe('automatic');
    expect(feeRecordingOf({ feeRecording: 'manual' })).toBe('manual');
  });

  it('leaves only the platform fees for the user, never tax, discounts, shipping or rebates', () => {
    for (const key of ['commissionFee', 'serviceFee', 'transactionFee', 'advertisingFee', 'affiliateAdsFee', 'growthXtraFee', 'logisticsServiceFee']) {
      expect(isManualFee('manual', key)).toBe(true);
      expect(isManualFee('automatic', key)).toBe(false);
    }
    for (const key of ['customTax', 'sellerPromotion', 'sellerVoucher', 'coinCashback', 'actualShipping', 'shippingVariance', 'buyerShipping', 'shippingRebate', 'platformRebate', 'refund']) {
      expect(isManualFee('manual', key)).toBe(false);
    }
  });

  it('treats every PPN-bearing fee as manual, so manual mode never splits fee PPN', () => {
    for (const key of PPN_BEARING_FEE_KEYS) expect(MANUAL_FEE_KEYS.has(key)).toBe(true);
  });

  it('lists exactly the group accounts used only by manual fees', () => {
    const used = new Map<string, Set<boolean>>();
    for (const [key, [group, field]] of Object.entries(KEY_TO_SLOT) as Array<[SettlementFeeKey, [string, string]]>) {
      if (group !== 'fees') continue;
      used.set(field, (used.get(field) ?? new Set()).add(MANUAL_FEE_KEYS.has(key)));
    }
    const feeOnly = [...used].filter(([, kinds]) => kinds.size === 1 && kinds.has(true)).map(([field]) => field).sort();
    expect([...FEE_ONLY_ACCOUNT_FIELDS].sort()).toEqual(feeOnly);
  });
});

describe('settlement preview summary', () => {
  const orders = [
    // 100,000 order: 8,000 platform fees, 500 PPh 22, 2,000 seller discount, 1,000 buyer shipping in.
    { netReleased: '90500.00', charges: { commissionFee: '5000.00', transactionFee: '3000.00', customTax: '500.00', sellerPromotion: '2000.00', buyerShipping: '1000.00' } },
    // TikTok-style fee reversal and a refund.
    { netReleased: '48000.00', charges: { commissionFee: '2500.00', serviceFee: '-500.00', refund: '1000.00' } },
  ];

  it('splits the statement into platform fees, other charges and refunds', () => {
    const summary = summarizeSettlement(orders, 'automatic');
    expect(summary).toEqual({
      feeRecording: 'automatic',
      orderAmount: '151000.00',
      platformFees: '10000.00',
      otherCharges: '1500.00',
      refunds: '1000.00',
      netReleased: '138500.00',
      feesToJournal: '0.00',
    });
  });

  it('reports the platform fees as fees to journal in manual mode', () => {
    const summary = summarizeSettlement(orders, 'manual');
    expect(summary.feesToJournal).toBe('10000.00');
    expect(summary.platformFees).toBe('10000.00');
    expect(summary.netReleased).toBe('138500.00');
  });

  it('handles an empty statement', () => {
    expect(summarizeSettlement([], 'manual')).toMatchObject({ orderAmount: '0.00', feesToJournal: '0.00' });
  });
});
