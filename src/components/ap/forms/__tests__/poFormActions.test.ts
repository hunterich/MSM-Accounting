import { describe, expect, it } from 'vitest';
import { PO_APPROVE_HINT, PO_APPROVE_LABEL, poSavedMessage } from '../poFormActions';

describe('purchase order approve action wording', () => {
    it('never says the PO was sent', () => {
        expect(PO_APPROVE_LABEL).toBe('Approve PO');
        for (const text of [PO_APPROVE_LABEL, poSavedMessage('PO-0007', 'APPROVED'), poSavedMessage('PO-0007', 'PENDING_APPROVAL'), poSavedMessage()]) {
            expect(text.toLowerCase()).not.toMatch(/\bsen[dt]\b/);
        }
        expect(PO_APPROVE_HINT).toMatch(/nothing is sent/i);
    });

    it('confirms the status the server actually saved', () => {
        expect(poSavedMessage('PO-0007', 'APPROVED')).toBe('Purchase order PO-0007 approved');
        expect(poSavedMessage('PO-0007', 'PENDING_APPROVAL')).toBe('Purchase order PO-0007 is waiting for approval');
        expect(poSavedMessage('PO-0007', 'Pending Approval')).toBe('Purchase order PO-0007 is waiting for approval');
        expect(poSavedMessage('PO-0007', 'DRAFT')).toBe('Purchase order PO-0007 saved as a draft');
    });

    it('does not claim approval when the status is unknown', () => {
        expect(poSavedMessage('PO-0007', '')).toBe('Purchase order PO-0007 saved');
        expect(poSavedMessage('PO-0007', undefined)).toBe('Purchase order PO-0007 saved');
        expect(poSavedMessage('  ', 'APPROVED')).toBe('Purchase order approved');
        expect(poSavedMessage(null, null)).toBe('Purchase order saved');
    });
});
