import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ member: vi.fn(), summary: vi.fn(), templates: vi.fn(), subscriptions: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { userOrganization: { findFirst: mocks.member }, billingRunSummary: { findUnique: mocks.summary },
  recurringInvoice: { findMany: mocks.templates }, subscription: { findMany: mocks.subscriptions } } }));
vi.mock('@/lib/cors', () => ({ withCors: (response: Response) => response, corsPreflightResponse: () => new Response(null, { status: 204 }) }));
import { GET } from '../billing-runs/route';

function request(kind = 'recurring-invoices', role = 'ADMIN') {
  return new NextRequest(`http://localhost/api/v1/billing-runs?kind=${kind}`, {
    headers: { 'x-org-id': 'org-a', 'x-user-id': 'user-a', 'x-role-type': role },
  });
}
beforeEach(() => { vi.resetAllMocks(); mocks.summary.mockResolvedValue(null); });

it('queries only the requesting company and requested job', async () => {
  mocks.member.mockResolvedValue({ role: { roleType: 'ADMIN', invoiceAccessScope: 'OWN' } });
  expect((await GET(request(), undefined)).status).toBe(200);
  expect(mocks.summary).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId_kind: { organizationId: 'org-a', kind: 'recurring-invoices' } } }));
});

it('resolves error labels only within the requesting company', async () => {
  mocks.member.mockResolvedValue({ role: { roleType: 'ADMIN', invoiceAccessScope: 'ALL' } });
  mocks.summary.mockResolvedValue({ details: { invoices: [], errors: [{ sourceId: 'template-1', message: 'Accounting period is closed or locked.' }] } });
  mocks.templates.mockResolvedValue([{ id: 'template-1', title: 'Monthly invoice' }]);
  const response = await GET(request(), undefined);
  expect((await response.json()).details.errors[0].label).toBe('Monthly invoice');
  expect(mocks.templates).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a', id: { in: ['template-1'] } } }));
});

it('denies users restricted to their own invoices before reading the summary', async () => {
  mocks.member.mockResolvedValue({ role: { roleType: 'CUSTOM', invoiceAccessScope: 'OWN', permissions: [{ canView: true }] } });
  expect((await GET(request('recurring-invoices', 'CUSTOM'), undefined)).status).toBe(403);
  expect(mocks.summary).not.toHaveBeenCalled();
});

it('requires settings view access for subscription run details', async () => {
  mocks.member.mockResolvedValueOnce({ role: { permissions: [{ canView: true }] } })
    .mockResolvedValueOnce({ role: { permissions: [] } });
  expect((await GET(request('subscriptions', 'CUSTOM'), undefined)).status).toBe(403);
  expect(mocks.summary).not.toHaveBeenCalled();
});

it('rejects missing membership and invalid job types', async () => {
  mocks.member.mockResolvedValue(null);
  expect((await GET(request(), undefined)).status).toBe(403);
  expect((await GET(request('other'), undefined)).status).toBe(400);
  expect(mocks.summary).not.toHaveBeenCalled();
});
