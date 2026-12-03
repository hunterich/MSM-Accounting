/** Stored shop settings define the receipt timing for new Shopee sales. */
export function shopeePaymentMode(platform: string, mappings: unknown) {
  if (platform.toUpperCase() !== 'SHOPEE' || !mappings || typeof mappings !== 'object' || !('paymentMode' in mappings)) return null;
  if (mappings.paymentMode === 'direct') return 'DIRECT';
  if (mappings.paymentMode === 'settlement_import') return 'SETTLEMENT_IMPORT';
  return null;
}
