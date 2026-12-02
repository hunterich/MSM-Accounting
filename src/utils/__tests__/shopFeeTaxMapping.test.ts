import { describe, expect, it } from 'vitest';
import { shopMappingsSchema } from '../../../types/api';
import { PPN_BEARING_FEE_KEYS, KEY_TO_SLOT } from '../settlementMapping';

const base = {
  paymentMode: 'direct' as const,
  vatInclusive: false,
};

describe('shop fee PPN setting (#244)', () => {
  it('is optional and off by default', () => {
    expect(shopMappingsSchema.safeParse(base).success).toBe(true);
    expect(shopMappingsSchema.safeParse({ ...base, tax: { feesIncludePpn: false } }).success).toBe(true);
  });

  it('requires an input tax account when fees include PPN', () => {
    const missing = shopMappingsSchema.safeParse({ ...base, tax: { feesIncludePpn: true } });
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.issues[0].path).toEqual(['tax', 'inputTaxAccountId']);
    expect(shopMappingsSchema.safeParse({ ...base, tax: { feesIncludePpn: true, inputTaxAccountId: 'acct-1400' } }).success).toBe(true);
  });

  it('accepts only a sensible included PPN rate', () => {
    const withRate = (feePpnRate: number) => shopMappingsSchema.safeParse({ ...base, tax: { feesIncludePpn: true, inputTaxAccountId: 'a', feePpnRate } }).success;
    expect(withRate(11)).toBe(true);
    expect(withRate(0)).toBe(false);
    expect(withRate(21)).toBe(false);
  });

  it('splits only platform fees, never discounts, vouchers, shipping, withholding tax or refunds', () => {
    for (const key of PPN_BEARING_FEE_KEYS) expect(KEY_TO_SLOT[key][0]).toBe('fees');
    for (const key of ['sellerPromotion', 'sellerVoucher', 'platformRebate', 'coinCashback', 'buyerShipping', 'actualShipping', 'shippingRebate', 'customTax', 'refund'] as const) {
      expect(PPN_BEARING_FEE_KEYS.has(key)).toBe(false);
    }
  });
});
