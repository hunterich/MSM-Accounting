import React from 'react';
import { expect, it, vi } from 'vitest';
// @ts-expect-error react-dom/server is present at runtime without project types.
import { renderToStaticMarkup } from 'react-dom/server';

const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({ useQuery: mocks.query }));
vi.mock('../../../stores/useAuthStore', () => ({ useAuthStore: (select: (state: unknown) => unknown) => select({ org: { id: 'org-a' }, user: { id: 'user-a' } }) }));
vi.mock('react-router-dom', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a> }));
import BillingRunSummary from '../BillingRunSummary';

it('shows actionable errors, generated invoices and a bounded-list notice', () => {
  mocks.query.mockReturnValue({ data: { lastCheckedAt: '2026-01-02T00:00:00Z', lastActivityAt: '2026-01-01T00:00:00Z', generated: 51, errorCount: 1,
    details: { invoices: [{ invoiceId: 'id-1', invoiceNumber: 'INV-1' }], errors: [{ sourceId: 't1', label: 'Monthly service', message: 'Accounting period is closed or locked.' }] } } });
  const html = renderToStaticMarkup(<BillingRunSummary kind="recurring-invoices" />);
  expect(html).toContain('51 invoice(s) created; 1 failed');
  expect(html).toContain('Monthly service: Accounting period is closed or locked.');
  expect(html).toContain('/ar/invoices/edit?invoiceId=id-1');
  expect(html).toContain('Showing up to 50');
  expect(mocks.query).toHaveBeenLastCalledWith(expect.objectContaining({ queryKey: ['billing-runs', 'org-a', 'user-a', 'recurring-invoices'] }));
});

it('surfaces a denied summary request instead of displaying results', () => {
  mocks.query.mockReturnValue({ isError: true, error: new Error('Full invoice access is required') });
  expect(renderToStaticMarkup(<BillingRunSummary kind="subscriptions" />)).toContain('Full invoice access is required');
});
