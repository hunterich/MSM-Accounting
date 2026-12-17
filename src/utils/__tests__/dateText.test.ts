import { describe, expect, it } from 'vitest';
import { formatDateLong, parseDateText } from '../dateText';

describe('formatDateLong', () => {
    it('shows a business day with the month spelled out', () => {
        expect(formatDateLong('2026-12-07')).toBe('7 Dec 2026');
        expect(formatDateLong('2026-07-12')).toBe('12 Jul 2026');
        expect(formatDateLong('2026-01-31')).toBe('31 Jan 2026');
    });

    it('does not shift the day for the browser time zone', () => {
        // new Date('2026-12-07') is UTC midnight: west of UTC that used to read as 6 Dec.
        expect(formatDateLong('2026-12-07')).toBe('7 Dec 2026');
    });

    it('reads a timestamp as its Jakarta business day', () => {
        expect(formatDateLong('2026-12-06T17:30:00.000Z')).toBe('7 Dec 2026');
        expect(formatDateLong('2026-12-07T16:59:00.000Z')).toBe('7 Dec 2026');
    });

    it('leaves empty or unreadable values alone', () => {
        expect(formatDateLong('')).toBe('');
        expect(formatDateLong(null)).toBe('');
        expect(formatDateLong('not a date')).toBe('not a date');
        expect(formatDateLong('2026-02-30')).toBe('2026-02-30');
    });
});

describe('parseDateText', () => {
    it('accepts the displayed form and round-trips it', () => {
        expect(parseDateText('7 Dec 2026')).toBe('2026-12-07');
        expect(parseDateText(formatDateLong('2026-07-12'))).toBe('2026-07-12');
        expect(parseDateText('  7  december 2026 ')).toBe('2026-12-07');
    });

    it('accepts Indonesian month names', () => {
        expect(parseDateText('7 Des 2026')).toBe('2026-12-07');
        expect(parseDateText('17 Agustus 2026')).toBe('2026-08-17');
        expect(parseDateText('1 Mei 2026')).toBe('2026-05-01');
    });

    it('accepts ISO and day-first numbers', () => {
        expect(parseDateText('2026-12-07')).toBe('2026-12-07');
        expect(parseDateText('07/12/2026')).toBe('2026-12-07');
        expect(parseDateText('7-12-2026')).toBe('2026-12-07');
        expect(parseDateText('7.12.2026')).toBe('2026-12-07');
    });

    it('rejects dates that do not exist or cannot be read', () => {
        expect(parseDateText('31/02/2026')).toBeNull();
        expect(parseDateText('12/31/2026')).toBeNull();
        expect(parseDateText('7 Foo 2026')).toBeNull();
        expect(parseDateText('2026-12')).toBeNull();
        expect(parseDateText('')).toBeNull();
    });
});
