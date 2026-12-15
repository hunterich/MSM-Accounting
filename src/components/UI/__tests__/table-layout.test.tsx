import React from 'react';
import { describe, expect, it } from 'vitest';
// @ts-expect-error This project does not ship @types/react-dom.
import { renderToStaticMarkup } from 'react-dom/server';
import Table from '../Table';

describe('Table layout', () => {
    it('aligns a header with its column', () => {
        const html = renderToStaticMarkup(<Table columns={[{ key: 'name', label: 'Name' }, { key: 'total', label: 'Total', align: 'right' }]}
            data={[{ name: 'A', total: 1 }]} />);
        expect(html).toContain('<th scope="col" class="text-right">Total</th>');
        expect(html).toContain('<td class="text-right">1</td>');
    });

    it('gives names more room than codes and amounts in the virtualized grid', () => {
        const data = Array.from({ length: 60 }, (_, i) => ({ code: `C${i}`, name: `Name ${i}`, total: i }));
        const html = renderToStaticMarkup(<Table columns={[
            { key: 'code', label: 'Code' }, { key: 'name', label: 'Customer Name' }, { key: 'total', label: 'Total', align: 'right' },
        ]} data={data} />);
        const widths = [...html.matchAll(/<col style="width:([\d.]+)%"/g)].slice(0, 3).map((m) => Number(m[1]));
        expect(widths).toHaveLength(3);
        expect(widths[1]).toBeGreaterThan(widths[0] * 2);
        expect(widths[0]).toBe(widths[2]);
    });

    it('uses an explicit column width as given', () => {
        const html = renderToStaticMarkup(<Table columns={[{ key: 'name', label: 'Name' }, { key: 'actions', label: '', width: '6rem' }]}
            data={[{ name: 'A' }]} />);
        expect(html).toContain('<col style="width:6rem"/>');
    });
});
