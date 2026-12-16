import { describe, expect, it } from 'vitest';
import { PO_APPROVE_HINT, PO_APPROVE_LABEL, poApprovedMessage } from '../poFormActions';

describe('purchase order approve action wording', () => {
    it('says the PO is approved, never sent', () => {
        expect(PO_APPROVE_LABEL).toBe('Approve PO');
        for (const text of [PO_APPROVE_LABEL, poApprovedMessage('PO-0007'), poApprovedMessage()]) {
            expect(text.toLowerCase()).not.toMatch(/\bsen[dt]\b/);
        }
        expect(PO_APPROVE_HINT).toMatch(/nothing is sent/i);
    });

    it('names the PO number when the save returned one', () => {
        expect(poApprovedMessage('PO-0007')).toBe('Purchase order PO-0007 approved');
        expect(poApprovedMessage('  ')).toBe('Purchase order approved');
        expect(poApprovedMessage(null)).toBe('Purchase order approved');
    });
});
