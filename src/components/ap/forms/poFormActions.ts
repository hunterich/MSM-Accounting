/**
 * Wording for the purchase-order form's main action. The action only saves the
 * PO with status Approved; nothing is emailed or otherwise sent to the vendor,
 * so the label and the confirmation must not say "send".
 */
export const PO_APPROVE_LABEL = 'Approve PO';
export const PO_APPROVE_HINT = 'Mark as approved. Nothing is sent to the vendor.';

export function poApprovedMessage(number?: string | null): string {
    const n = typeof number === 'string' ? number.trim() : '';
    return n ? `Purchase order ${n} approved` : 'Purchase order approved';
}
