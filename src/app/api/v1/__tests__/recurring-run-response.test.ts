import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
vi.mock('@/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/cors', () => ({ withCors: (response: Response) => response, corsPreflightResponse: () => new Response(null, { status: 204 }) }));
vi.mock('@/lib/billing-run-summary', () => ({ recordBillingRun: async () => ({ generated: 1, invoiceNumbers: ['INV-1'], errors: [], invoices: [{ invoiceId: 'private-id', invoiceNumber: 'INV-1' }] }) }));
vi.mock('@/lib/recurring-invoices', () => ({ runDueRecurringInvoices: vi.fn() }));
import { POST } from '../recurring-invoices/run/route';

it('preserves the existing run response without exposing the summary-only invoice IDs', async () => {
  const request = new NextRequest('http://localhost/api/v1/recurring-invoices/run', { method: 'POST',
    headers: { 'x-org-id': 'org-a', 'x-user-id': 'user-a', 'x-role-type': 'ADMIN' } });
  expect(await (await POST(request, undefined)).json()).toEqual({ generated: 1, invoiceNumbers: ['INV-1'], errors: [] });
});
