import { describe, expect, it } from 'vitest';
import { parseSortParams, type SortDirection } from '../api-utils';

const columns = {
    date: (d: SortDirection) => ({ issueDate: d }),
    vendor: (d: SortDirection) => ({ vendor: { name: d } }),
} as Record<string, (d: SortDirection) => Record<string, unknown>>;
const fallback = [{ issueDate: 'desc' }, { id: 'desc' }];
const params = (query: string) => new URLSearchParams(query);

describe('parseSortParams', () => {
    it('keeps the route default without sortBy', () => {
        expect(parseSortParams(params(''), columns, fallback)).toBe(fallback);
    });

    it('maps an allow-listed column, defaulting to ascending, with an id tie-breaker', () => {
        expect(parseSortParams(params('sortBy=vendor'), columns, fallback)).toEqual([{ vendor: { name: 'asc' } }, { id: 'asc' }]);
        expect(parseSortParams(params('sortBy=date&sortDir=desc'), columns, fallback)).toEqual([{ issueDate: 'desc' }, { id: 'desc' }]);
    });

    it('rejects unknown columns and directions instead of passing them to Prisma', () => {
        expect(() => parseSortParams(params('sortBy=passwordHash'), columns, fallback)).toThrow('Invalid sortBy');
        expect(() => parseSortParams(params('sortBy=toString'), columns, fallback)).toThrow('Invalid sortBy');
        expect(() => parseSortParams(params('sortBy=date&sortDir=sideways'), columns, fallback)).toThrow('Invalid sortDir');
    });
});
