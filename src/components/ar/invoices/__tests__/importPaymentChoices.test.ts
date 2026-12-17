import { describe, expect, it } from 'vitest';
import { PAYMENT_CHOICES } from '../importPaymentChoices';

describe('marketplace import payment choices', () => {
    it('describes what each option records instead of a bare Paid / Unpaid', () => {
        const labels = [PAYMENT_CHOICES.receipt.label, PAYMENT_CHOICES.open.label];
        expect(labels).not.toContain('Paid');
        expect(labels).not.toContain('Unpaid');
    });

    it('says the receipt goes to the clearing account for the full total', () => {
        const text = PAYMENT_CHOICES.receipt.detail('Shopee');
        expect(text).toMatch(/receipt/i);
        expect(text).toMatch(/full total/i);
        expect(text).toMatch(/clearing account/i);
    });

    it('says the unpaid choice waits for that platform\'s settlement import', () => {
        expect(PAYMENT_CHOICES.open.detail('Shopee')).toMatch(/open in receivables until you import the Shopee settlement/);
        expect(PAYMENT_CHOICES.open.detail('TikTok')).toMatch(/TikTok settlement/);
    });
});
