/**
 * What each "payment on import" choice actually records (see
 * lib/marketplace-import.ts): the invoice is always posted as sent on the
 * shipment date; the choice only decides whether a receipt is posted too.
 */
export interface ImportPaymentChoice {
    label: string;
    detail: (platform: string) => string;
}

export const PAYMENT_CHOICES: Record<'receipt' | 'open', ImportPaymentChoice> = {
    /** recordPayment: true → createMarketplaceReceipt for the full invoice total. */
    receipt: {
        label: 'Record receipt now',
        detail: () => "Each new invoice is marked paid with a receipt for its full total into the shop's clearing account, dated the shipment date.",
    },
    /** recordPayment: false → invoice stays open (receivable). */
    open: {
        label: 'Leave unpaid until settlement',
        detail: (platform: string) => `Each new invoice stays open in receivables until you import the ${platform} settlement.`,
    },
};
