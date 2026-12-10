import { jakartaToday } from './dashboardPeriod';

/**
 * Today's business day as `YYYY-MM-DD`, for defaulting document dates.
 *
 * Postings, period locks and reports all read dates in the company's business
 * time zone (see `lib/accounting-date.ts`). `new Date().toISOString()` gives the
 * UTC day instead, so a document opened before 07:00 WIB used to default to
 * yesterday — and on the 1st, to the previous (possibly closed) period.
 */
export function businessToday(now: Date = new Date()): string {
    return jakartaToday(now);
}
