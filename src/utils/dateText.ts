import { accountingDay } from '../../lib/accounting-date';

/**
 * Unambiguous date text for screens where dd/mm vs mm/dd is easy to misread:
 * `2026-12-07` → `7 Dec 2026`. Month names are fixed English abbreviations,
 * so the text is the same whatever the browser's locale or time zone.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealDay(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1 || year < 1000) return false;
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return day <= last;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * `YYYY-MM-DD` (a business day) → `7 Dec 2026`, without any time-zone shift.
 * A full timestamp is first converted to its Jakarta business day. Anything
 * unreadable comes back unchanged; empty input gives ''.
 */
export function formatDateLong(value: string | null | undefined): string {
    if (!value) return '';
    let day = value.trim();
    if (!DAY_RE.test(day)) {
        const instant = new Date(day);
        if (Number.isNaN(instant.getTime())) return value;
        day = accountingDay(instant);
    }
    const [, y, m, d] = DAY_RE.exec(day)!;
    if (!isRealDay(Number(y), Number(m), Number(d))) return value;
    return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

const MONTH_LOOKUP: Record<string, number> = {
    jan: 1, january: 1, januari: 1,
    feb: 2, february: 2, februari: 2, peb: 2,
    mar: 3, march: 3, maret: 3,
    apr: 4, april: 4,
    may: 5, mei: 5,
    jun: 6, june: 6, juni: 6,
    jul: 7, july: 7, juli: 7,
    aug: 8, august: 8, agu: 8, agt: 8, agustus: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10, okt: 10, oktober: 10,
    nov: 11, november: 11, nop: 11, nopember: 11,
    dec: 12, december: 12, des: 12, desember: 12,
};

/**
 * Typed date text → `YYYY-MM-DD`, or null when it isn't a real date.
 * Accepts `7 Dec 2026` (English or Indonesian month names), `2026-12-07`,
 * and day-first numbers `7/12/2026` / `07-12-2026` / `07.12.2026`, the
 * Indonesian convention used on the app's reports.
 */
export function parseDateText(text: string): string | null {
    const t = text.trim().replace(/\s+/g, ' ');
    let year: number; let month: number; let day: number;
    let m: RegExpExecArray | null;
    if ((m = DAY_RE.exec(t))) {
        [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
    } else if ((m = /^(\d{1,2})[ -]([A-Za-z]+)\.?[ -,]*(\d{4})$/.exec(t))) {
        const monthNo = MONTH_LOOKUP[m[2].toLowerCase()];
        if (!monthNo) return null;
        [year, month, day] = [Number(m[3]), monthNo, Number(m[1])];
    } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) {
        [year, month, day] = [Number(m[3]), Number(m[2]), Number(m[1])];
    } else {
        return null;
    }
    return isRealDay(year, month, day) ? `${year}-${pad(month)}-${pad(day)}` : null;
}
