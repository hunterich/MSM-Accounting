export type SettlementFeeKey =
  | 'commissionFee' | 'serviceFee' | 'orderProcessingFee' | 'transactionFee' | 'campaignFee'
  | 'sellerPromotion' | 'refund' | 'buyerShipping' | 'actualShipping' | 'shippingRebate'
  | 'sellerVoucher' | 'platformRebate' | 'coinCashback' | 'customTax' | 'growthXtraFee' | 'freeShippingXtraFee' | 'otherPlatformFee'
  | 'platformServiceFee' | 'shippingVariance' | 'advertisingFee'
  // Finer fee lines (detailed breakdown). In grouped mode each posts to the
  // same account as the coarser fee it used to be counted in.
  | 'amsCommissionFee' | 'dynamicCommissionFee' | 'mallServiceFee' | 'cashbackServiceFee'
  | 'affiliateAdsFee' | 'logisticsServiceFee';

// Shopee Income-sheet column header (normalized: lowercased, non-alphanumerics stripped) → canonical key
export const SHOPEE_COLUMN_TO_KEY: Record<string, SettlementFeeKey> = {
  amscommissionfee: 'amsCommissionFee', commissionfee: 'commissionFee',
  servicefee: 'serviceFee', sellerorderprocessingfee: 'orderProcessingFee',
  transactionfee: 'transactionFee', campaignfee: 'campaignFee',
  yoursellerproductpromotion: 'sellerPromotion', refundamount: 'refund',
  shippingfeepaidbybuyer: 'buyerShipping', actualshippingfee: 'actualShipping',
  shippingrebatefromshopee: 'shippingRebate',
  vouchersponsoredbyseller: 'sellerVoucher', rebateprovidedbyshopee: 'platformRebate',
  coincashbacksponsoredbyseller: 'coinCashback', customtax: 'customTax',
  commissionfeeincludingppn10: 'commissionFee', biayapembayaran: 'transactionFee',
  shippingfeechargedbylogisticprovider: 'actualShipping', reverseshippingfee: 'actualShipping', returntosellerfee: 'actualShipping',
  shippingrebatefromlogisticprovider: 'shippingRebate',
  biayagratisongkirxtraukuranbiasakategorid: 'freeShippingXtraFee',
  biayagratisongkirxtraukuranbiasakategorig: 'freeShippingXtraFee',
  otherfee: 'otherPlatformFee', wht22: 'customTax',
  cofundvouchersponsoredbyseller: 'sellerVoucher', cofundcoincashbacksponsoredbyseller: 'coinCashback',
};

// Real TikTok income_ file: normalized Indonesian column → canonical key.
// Unrepresented fees leave a payout difference for review.
export const TIKTOK_COLUMN_TO_KEY: Record<string, SettlementFeeKey> = {
  biayakomisiplatform: 'commissionFee',
  biayakomisisebelumdiskon: 'commissionFee',
  komisidinamis: 'dynamicCommissionFee',
  komisiafiliasi: 'serviceFee',
  komisimitraafiliasi: 'serviceFee',
  depositkomisiafiliasi: 'serviceFee',
  pengembaliandanakomisiafiliasi: 'serviceFee',
  komisiiklantokoafiliasi: 'affiliateAdsFee',
  komisiiklantokomitraafiliasi: 'affiliateAdsFee',
  biayaiklangmvmax: 'advertisingFee',
  biayapembayaran: 'transactionFee',
  biayapemrosesanpesanan: 'orderProcessingFee',
  biayalayananmall: 'mallServiceFee',
  biayalayanancashbackbonus: 'cashbackServiceFee',
  biayalayananpreorder: 'platformServiceFee',
  biayalayanankhususlive: 'platformServiceFee',
  biayalayanankhususplatform: 'platformServiceFee',
  diskonpenjual: 'sellerPromotion',
  // Net product refund after the seller discount; the before-discount and
  // discount-refund columns are components of this value, not extra refunds.
  totalpengembaliandanasetelahdiskon: 'refund',
  subtotalpengembaliandanasetelahdiskonpenjual: 'refund',
  biayalayananprogramgrowthxtra: 'growthXtraFee',
  biayalayananlogistik: 'actualShipping',
  ongkir: 'actualShipping',
  pphpasal22dipungut: 'customTax',
};

// Platform fees that carry PPN on the platform's tax invoice (#244). Discounts,
// vouchers, shipping, withholding tax and refunds are not PPN-bearing fees.
export const PPN_BEARING_FEE_KEYS: ReadonlySet<SettlementFeeKey> = new Set<SettlementFeeKey>([
  'commissionFee', 'serviceFee', 'orderProcessingFee', 'transactionFee', 'campaignFee',
  'growthXtraFee', 'freeShippingXtraFee', 'otherPlatformFee', 'platformServiceFee',
  'amsCommissionFee', 'dynamicCommissionFee', 'mallServiceFee', 'cashbackServiceFee',
]);

/**
 * Charge keys whose magnitude flows INTO the wallet (revenue / subsidy), so they
 * credit their GL account and add to what the platform releases. Everything else
 * is a fee/cost the platform withholds and so debits its account.
 */
export const SETTLEMENT_INCOME_KEYS: readonly SettlementFeeKey[] = ['buyerShipping', 'shippingRebate', 'platformRebate'];

// canonical key → [ShopMappings group, field]. The actual GL account lives in mappings[group][field],
// configured by the operator on the integration form.
export const KEY_TO_SLOT: Record<SettlementFeeKey, ['fees' | 'shipping' | 'others', string]> = {
  commissionFee: ['fees', 'platformFeeAccountId'], serviceFee: ['fees', 'affiliateFeeAccountId'],
  orderProcessingFee: ['fees', 'platformFeeAccountId'], transactionFee: ['fees', 'platformFeeAccountId'],
  campaignFee: ['fees', 'platformFeeAccountId'], sellerPromotion: ['fees', 'sellerDiscountAccountId'],
  refund: ['others', 'refundAccountId'], buyerShipping: ['shipping', 'buyerShippingRevenueAccountId'],
  actualShipping: ['shipping', 'actualShippingCostAccountId'], shippingRebate: ['shipping', 'platformShippingSubsidyAccountId'],
  sellerVoucher: ['others', 'sellerVoucherAccountId'], platformRebate: ['others', 'platformVoucherAccountId'],
  coinCashback: ['others', 'coinCashbackAccountId'], customTax: ['others', 'withholdingTaxAccountId'],
  growthXtraFee: ['fees', 'growthXtraAccountId'],
  freeShippingXtraFee: ['fees', 'freeShippingXtraAccountId'], otherPlatformFee: ['fees', 'otherPlatformFeeAccountId'],
  platformServiceFee: ['fees', 'platformFeeAccountId'], shippingVariance: ['fees', 'shippingVarianceAccountId'],
  advertisingFee: ['fees', 'advertisingFeeAccountId'],
  amsCommissionFee: ['fees', 'platformFeeAccountId'], dynamicCommissionFee: ['fees', 'platformFeeAccountId'],
  mallServiceFee: ['fees', 'platformFeeAccountId'], cashbackServiceFee: ['fees', 'platformFeeAccountId'],
  affiliateAdsFee: ['fees', 'advertisingFeeAccountId'], logisticsServiceFee: ['fees', 'shippingVarianceAccountId'],
};

export const TIKTOK_SETTLEMENT_CHARGE_LABELS: Partial<Record<SettlementFeeKey, string>> = {
  commissionFee: 'Platform commission',
  dynamicCommissionFee: 'Dynamic commission',
  mallServiceFee: 'Mall service fee',
  cashbackServiceFee: 'Cashback bonus service fee',
  platformServiceFee: 'Other platform service fees',
  orderProcessingFee: 'Order processing',
  transactionFee: 'Payment processing',
  serviceFee: 'Affiliate commission',
  advertisingFee: 'GMV Max ads',
  affiliateAdsFee: 'Affiliate shop ads commission',
  shippingVariance: 'Net shipping',
  logisticsServiceFee: 'Logistics service fee',
  actualShipping: 'Shipping and logistics',
  growthXtraFee: 'Growth Xtra',
  customTax: 'PPh 22 withholding',
  sellerPromotion: 'Seller discount',
  refund: 'Product refunds',
};

// ── Fee breakdown (Connect Shop) ──────────────────────────────────────────
// Grouped: every fee posts to its group account (KEY_TO_SLOT), as Accurate does.
// Detailed: each fee line on the statement may name its own account; a line
// left blank still posts to its group account.
export type FeeBreakdown = 'grouped' | 'detailed';

/** Group accounts by mapping slot, labelled as the shop settings show them. */
export const FEE_GROUP_LABELS: Record<string, string> = {
  'fees.sellerDiscountAccountId': 'Additional Merchant Discount',
  'fees.shippingVarianceAccountId': 'Additional / Deficiency Shipping Expense',
  'fees.platformFeeAccountId': 'Service and Additional Platform',
  'fees.adjustmentAccountId': 'Adjustment Fee',
  'fees.affiliateFeeAccountId': 'Affiliate Fee',
  'fees.advertisingFeeAccountId': 'Advertising Fee',
  'fees.growthXtraAccountId': 'TikTok Growth Xtra Fee',
  'fees.freeShippingXtraAccountId': 'Shopee Free Shipping XTRA Fee',
  'fees.otherPlatformFeeAccountId': 'Shopee Other Fee',
  'others.withholdingTaxAccountId': 'Withholding Tax (PPh 22)',
  'others.refundAccountId': 'Refund',
  'others.sellerVoucherAccountId': 'Seller-borne Voucher',
  'others.platformVoucherAccountId': 'Platform-borne Voucher',
  'others.coinCashbackAccountId': 'Coin Cashback',
  'shipping.buyerShippingRevenueAccountId': 'Buyer-paid Shipping',
  'shipping.actualShippingCostAccountId': 'Actual Shipping Cost',
  'shipping.platformShippingSubsidyAccountId': 'Platform Shipping Subsidy',
};

export interface FeeLine { key: SettlementFeeKey; label: string; column: string }

/** The fee lines each marketplace statement carries, in statement order. */
export const FEE_LINES: Record<'SHOPEE' | 'TIKTOK', FeeLine[]> = {
  SHOPEE: [
    { key: 'commissionFee', label: 'Commission fee', column: 'Commission Fee' },
    { key: 'amsCommissionFee', label: 'AMS (affiliate) commission', column: 'AMS Commission Fee' },
    { key: 'serviceFee', label: 'Service fee', column: 'Service Fee' },
    { key: 'orderProcessingFee', label: 'Order processing fee', column: 'Seller Order Processing Fee' },
    { key: 'transactionFee', label: 'Transaction (payment) fee', column: 'Transaction Fee' },
    { key: 'campaignFee', label: 'Campaign fee', column: 'Campaign Fee' },
    { key: 'freeShippingXtraFee', label: 'Free Shipping XTRA fee', column: 'Biaya Gratis Ongkir XTRA' },
    { key: 'otherPlatformFee', label: 'Other fee', column: 'Other Fee' },
    { key: 'sellerPromotion', label: 'Seller product promotion', column: 'Your Seller Product Promotion' },
    { key: 'sellerVoucher', label: 'Seller voucher', column: 'Voucher Sponsored by Seller' },
    { key: 'coinCashback', label: 'Coin cashback by seller', column: 'Coin Cashback Sponsored by Seller' },
    { key: 'actualShipping', label: 'Shipping charged by logistics', column: 'Actual Shipping Fee / Reverse Shipping Fee' },
    { key: 'buyerShipping', label: 'Shipping paid by buyer', column: 'Shipping Fee Paid by Buyer' },
    { key: 'shippingRebate', label: 'Shipping rebate', column: 'Shipping Rebate From Shopee' },
    { key: 'platformRebate', label: 'Rebate from Shopee', column: 'Rebate Provided by Shopee' },
    { key: 'customTax', label: 'Withholding tax (PPh 22)', column: 'WHT 22' },
  ],
  TIKTOK: [
    { key: 'commissionFee', label: 'Platform commission', column: 'Biaya komisi platform' },
    { key: 'dynamicCommissionFee', label: 'Dynamic commission', column: 'Komisi dinamis' },
    { key: 'mallServiceFee', label: 'Mall service fee', column: 'Biaya layanan Mall' },
    { key: 'cashbackServiceFee', label: 'Cashback bonus service fee', column: 'Biaya layanan cashback bonus' },
    { key: 'platformServiceFee', label: 'Other platform service fees', column: 'Biaya layanan pre-order / live / platform' },
    { key: 'orderProcessingFee', label: 'Order processing fee', column: 'Biaya pemrosesan pesanan' },
    { key: 'transactionFee', label: 'Payment fee', column: 'Biaya pembayaran' },
    { key: 'growthXtraFee', label: 'Growth Xtra program fee', column: 'Biaya layanan Program Growth Xtra' },
    { key: 'serviceFee', label: 'Affiliate commission', column: 'Komisi Afiliasi' },
    { key: 'affiliateAdsFee', label: 'Affiliate shop ads commission', column: 'Komisi Iklan Toko afiliasi' },
    { key: 'advertisingFee', label: 'GMV Max ads', column: 'Biaya iklan GMV Max' },
    { key: 'shippingVariance', label: 'Net shipping', column: 'Ongkir (without logistics service fee)' },
    { key: 'logisticsServiceFee', label: 'Logistics service fee', column: 'Biaya layanan logistik' },
    { key: 'customTax', label: 'Withholding tax (PPh 22)', column: 'PPh Pasal 22 dipungut' },
  ],
};

export function isSettlementFeeKey(key: string): key is SettlementFeeKey {
  return Object.hasOwn(KEY_TO_SLOT, key);
}

type MappingShape = { feeBreakdown?: unknown; feeLines?: unknown } & Record<string, unknown>;

/** The account a fee line names itself in detailed mode, if any. */
export function detailedFeeAccount(mappings: MappingShape, key: SettlementFeeKey): string | null {
  if (mappings.feeBreakdown !== 'detailed') return null;
  const lines = mappings.feeLines;
  if (!lines || typeof lines !== 'object' || Array.isArray(lines)) return null;
  const id = (lines as Record<string, unknown>)[key];
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** The group account a fee posts to when it has no detailed account. */
export function groupFeeAccount(mappings: MappingShape, key: SettlementFeeKey): string | null {
  const [group, field] = KEY_TO_SLOT[key];
  const slot = mappings[group];
  const id = slot && typeof slot === 'object' ? (slot as Record<string, unknown>)[field] : null;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

// ── Fee recording (#222) ──────────────────────────────────────────────────
// automatic: the settlement posts every fee to its mapped account.
// manual: the platform's own fees (and the PPN in them) stay in the
// settlement account; the user records them in a payment journal from the
// platform statement. Withholding tax, discounts, vouchers, shipping and
// rebates still post automatically.
export type FeeRecording = 'automatic' | 'manual';

/** Fees left for the user's own journal when fee recording is manual. */
export const MANUAL_FEE_KEYS: ReadonlySet<SettlementFeeKey> = new Set<SettlementFeeKey>([
  'commissionFee', 'serviceFee', 'orderProcessingFee', 'transactionFee', 'campaignFee',
  'growthXtraFee', 'freeShippingXtraFee', 'otherPlatformFee', 'platformServiceFee', 'advertisingFee',
  'amsCommissionFee', 'dynamicCommissionFee', 'mallServiceFee', 'cashbackServiceFee',
  'affiliateAdsFee', 'logisticsServiceFee',
]);

export function feeRecordingOf(mappings: { feeRecording?: unknown } | null | undefined): FeeRecording {
  return mappings?.feeRecording === 'manual' ? 'manual' : 'automatic';
}

/** Whether a charge is left for the user's journal under the given recording. */
export function isManualFee(recording: FeeRecording, key: string): boolean {
  return recording === 'manual' && MANUAL_FEE_KEYS.has(key as SettlementFeeKey);
}

/** Group mapping fields used only by fees in MANUAL_FEE_KEYS. */
export const FEE_ONLY_ACCOUNT_FIELDS = [
  'platformFeeAccountId', 'affiliateFeeAccountId', 'advertisingFeeAccountId',
  'growthXtraAccountId', 'freeShippingXtraAccountId', 'otherPlatformFeeAccountId',
] as const;
