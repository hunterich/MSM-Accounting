import { useState } from 'react';
import { useDebouncedSearch } from './useDebouncedSearch';
import type { TableSort } from '../components/UI/Table';

/** Keep each filter combination on its first page, including kept-alive tabs. */
export function useCatalogPagination<T extends Record<string, string | number | undefined>>(filters: T) {
    const search = useDebouncedSearch(String(filters.search ?? ''));
    // Sorting is done by the API across every page; a new sort starts on page 1.
    const [sort, setSort] = useState<TableSort | null>(null);
    const sortQuery: Record<string, string> = sort ? { sortBy: sort.key, sortDir: sort.direction === 'descending' ? 'desc' : 'asc' } : {};
    const queryFilters = { ...filters, ...('search' in filters ? { search } : {}), ...sortQuery };
    const key = JSON.stringify(queryFilters);
    const [position, setPosition] = useState({ key, page: 1 });
    const [limit, setLimit] = useState(20);
    if (position.key !== key) setPosition({ key, page: 1 });
    const page = position.key === key ? position.page : 1;
    const onPageChange = (next: number) => setPosition({ key, page: Math.max(1, next) });
    const onLimitChange = (next: number) => {
        setLimit(next);
        setPosition({ key, page: 1 });
    };
    return { query: { ...queryFilters, page, limit }, page, limit, onPageChange, onLimitChange, sort, onSortChange: setSort };
}

export function catalogStatus(value: string) {
    return ({ Unpaid: 'OPEN', Billed: 'PARTIAL_RECEIVED' } as Record<string, string>)[value]
        ?? value.toUpperCase().replaceAll(' ', '_');
}
