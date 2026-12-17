type SearchableItem = {
    name?: unknown;
    sku?: unknown;
    code?: unknown;
    id?: unknown;
};

const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').toLowerCase();

/**
 * True when an item picker entry matches what the user typed: name, SKU or the
 * code shown in the picker (which is the SKU, falling back to the id).
 * Case-insensitive and ignores surrounding spaces, so "wgt-a " finds WGT-A.
 */
export function matchesItemSearch(item: SearchableItem, term: string): boolean {
    const q = term.trim().toLowerCase();
    if (!q) return false;
    return [item.name, item.sku, item.code, item.id].some((field) => text(field).includes(q));
}
