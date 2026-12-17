import { describe, expect, it } from 'vitest';
import { businessToday } from '../businessDate';

describe('businessToday', () => {
    it('uses the Jakarta business day, not the UTC day', () => {
        // 06:30 WIB on 1 Nov is still 31 Oct in UTC.
        expect(businessToday(new Date('2026-10-31T23:30:00Z'))).toBe('2026-11-01');
    });

    it('matches the UTC day once both calendars agree', () => {
        expect(businessToday(new Date('2026-11-01T10:00:00Z'))).toBe('2026-11-01');
    });
});
