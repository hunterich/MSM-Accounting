/**
 * Wording for the purchase-order form's main action. The action saves the PO
 * as Approved, or, when the company requires approval for purchase orders,
 * the server holds it at Pending approval. Nothing is emailed or otherwise
 * sent to the vendor, so the label and the confirmation must not say "send".
 */
export const PO_APPROVE_LABEL = 'Approve PO';
export const PO_APPROVE_HINT = 'Approve, or route for approval if required. Nothing is sent to the vendor.';

const STATUS_PHRASE: Record<string, string> = {
    APPROVED: 'approved',
    PENDING_APPROVAL: 'is waiting for approval',
    DRAFT: 'saved as a draft',
    PARTIAL_RECEIVED: 'saved (partially received)',
    CLOSED: 'saved (closed)',
    CANCELLED: 'saved (cancelled)',
};

/** Confirmation that names the status the server actually saved. */
export function poSavedMessage(number?: string | null, status?: string | null): string {
    const n = typeof number === 'string' ? number.trim() : '';
    const key = typeof status === 'string' ? status.trim().toUpperCase().replace(/[\s-]+/g, '_') : '';
    const phrase = STATUS_PHRASE[key] ?? 'saved';
    return n ? `Purchase order ${n} ${phrase}` : `Purchase order ${phrase}`;
}
