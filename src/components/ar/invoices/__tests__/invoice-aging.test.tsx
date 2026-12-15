import React from 'react';
import { describe, expect, it } from 'vitest';
// @ts-expect-error This project does not ship @types/react-dom.
import { renderToStaticMarkup } from 'react-dom/server';
import InvoiceCatalogPanel from '../InvoiceCatalogPanel';

describe('invoice catalog aging', () => {
  for (const status of ['PENDING_APPROVAL', 'Pending Approval', 'Draft']) {
    it(`does not age an unposted ${status} invoice`, () => {
      const html = renderToStaticMarkup(<InvoiceCatalogPanel
        data={[{ id: 'invoice-1', number: 'INV-1', status, dueDate: '2020-01-01' }]}
        filters={{ searchTerm: '', status: '', dateFrom: '', dateTo: '' }}
        onSearchChange={() => {}} onFilterChange={() => {}} onDateRangeChange={() => {}}
        onSelectInvoice={() => {}} onViewInvoice={() => {}} onEditInvoice={() => {}} onPrintInvoice={() => {}}
      />);
      expect(html).toContain('aria-label="Not applicable"');
    });
  }
});
