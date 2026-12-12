import React from 'react';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error This project does not ship @types/react-dom.
import { renderToStaticMarkup } from 'react-dom/server';
import Table from '../Table';

const columns = [{ key: 'name', label: 'Name', sortable: true }, { key: 'total', label: 'Total' }];
const rows = [{ name: 'Beta', total: 1 }, { name: 'Alpha', total: 2 }];
const paging = { page: 1, limit: 20, total: 40, onPageChange: vi.fn(), onLimitChange: vi.fn() };

describe('Table sorting', () => {
    it('offers keyboard-operable header sorting on an unpaged table', () => {
        const html = renderToStaticMarkup(<Table columns={columns} data={rows} />);
        expect(html).toContain('aria-sort="none"');
        expect(html).toContain('tabindex="0"');
    });

    it('does not offer page-only sorting on a server-paged table', () => {
        const html = renderToStaticMarkup(<Table columns={columns} data={rows} pagination={paging} />);
        expect(html).not.toContain('aria-sort');
        expect(html).toContain('<th scope="col" class="">Name</th>');
    });

    it('shows the server sort and leaves the server order untouched', () => {
        const html = renderToStaticMarkup(<Table columns={columns} data={rows} pagination={paging}
            sort={{ key: 'name', direction: 'descending' }} onSortChange={vi.fn()} />);
        expect(html).toContain('aria-sort="descending"');
        expect(html.indexOf('Beta')).toBeLessThan(html.indexOf('Alpha'));
    });
});
