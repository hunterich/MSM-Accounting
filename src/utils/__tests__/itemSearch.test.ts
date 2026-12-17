import { describe, expect, it } from 'vitest';
import { matchesItemSearch } from '../itemSearch';

const widget = { id: 'cmx123abc', name: 'Widget A', sku: 'WGT-A', code: 'WGT-A' };

describe('matchesItemSearch', () => {
    it('finds an item by the exact SKU shown in the picker', () => {
        expect(matchesItemSearch(widget, 'WGT-A')).toBe(true);
    });

    it('ignores case and surrounding spaces', () => {
        expect(matchesItemSearch(widget, 'wgt-a')).toBe(true);
        expect(matchesItemSearch(widget, '  WGT-A ')).toBe(true);
    });

    it('still finds an item by name or partial name', () => {
        expect(matchesItemSearch(widget, 'Widget A')).toBe(true);
        expect(matchesItemSearch(widget, 'widg')).toBe(true);
    });

    it('matches the displayed code when the item has no SKU', () => {
        expect(matchesItemSearch({ id: 'item-9', name: 'Service', sku: '', code: 'item-9' }, 'ITEM-9')).toBe(true);
    });

    it('does not match unrelated text or an empty search', () => {
        expect(matchesItemSearch(widget, 'WGT-B')).toBe(false);
        expect(matchesItemSearch(widget, '   ')).toBe(false);
        expect(matchesItemSearch({ name: null, sku: undefined }, 'x')).toBe(false);
    });
});
