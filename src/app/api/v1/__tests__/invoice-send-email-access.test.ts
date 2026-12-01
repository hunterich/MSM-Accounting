import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/prisma', () => ({ prisma: {
  userOrganization: { findFirst: vi.fn() },
  salesInvoice: { findFirst: vi.fn() },
  salesInvoiceAuditLog: { create: vi.fn() },
  $transaction: vi.fn(),
} }));
vi.mock('@/lib/cors', () => ({ withCors: (response: Response) => response, corsPreflightResponse: () => new Response(null, { status: 204 }) }));
vi.mock('@/lib/email', () => ({ sendInvoiceEmail: vi.fn() }));

import { prisma } from '@/lib/prisma';
import { sendInvoiceEmail } from '@/lib/email';
import { POST } from '../invoices/[id]/send-email/route';

const invoice = {
  id: 'inv-1', organizationId: 'org-a', createdById: 'owner', status: 'SENT',
  number: 'INV-1', totalAmount: 100, dueDate: null,
  customer: { name: 'Customer' }, organization: { displayName: 'Company', emailFromName: null },
};
const params = { params: Promise.resolve({ id: 'inv-1' }) };

function request(user = 'owner', org = 'org-a') {
  return new NextRequest('http://localhost/api/v1/invoices/inv-1/send-email', {
    method: 'POST',
    headers: { 'x-org-id': org, 'x-user-id': user, 'x-role-type': 'STAFF', 'content-type': 'application/json' },
    body: JSON.stringify({ to: 'customer@example.test' }),
  });
}

function membership(scope: 'OWN' | 'ALL') {
  vi.mocked(prisma.userOrganization.findFirst).mockResolvedValue({
    role: { roleType: 'STAFF', invoiceAccessScope: scope, permissions: [{ canEdit: true }] },
  } as never);
}

beforeEach(() => {
  vi.resetAllMocks();
  invoice.status = 'SENT';
  membership('OWN');
  vi.mocked(prisma.salesInvoice.findFirst).mockImplementation((async (args: any) => {
    const where = args.where;
    return where.id === invoice.id && where.organizationId === invoice.organizationId
      && (!where.createdById || where.createdById === invoice.createdById) ? invoice as never : null;
  }) as never);
  vi.mocked(prisma.salesInvoiceAuditLog.create).mockResolvedValue({} as never);
});

describe('invoice email access', () => {
  it('allows a user with OWN access to email their invoice', async () => {
    expect((await POST(request(), params)).status).toBe(200);
    expect(sendInvoiceEmail).toHaveBeenCalledOnce();
    expect(prisma.salesInvoiceAuditLog.create).toHaveBeenCalledOnce();
  });

  it('hides another user’s invoice and does not send or post it', async () => {
    invoice.status = 'DRAFT';
    expect((await POST(request('other'), params)).status).toBe(404);
    expect(sendInvoiceEmail).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.salesInvoiceAuditLog.create).not.toHaveBeenCalled();
  });

  it('allows ALL access to another user’s invoice', async () => {
    membership('ALL');
    expect((await POST(request('other'), params)).status).toBe(200);
    expect(sendInvoiceEmail).toHaveBeenCalledOnce();
  });

  it('hides invoices from another organization', async () => {
    membership('ALL');
    expect((await POST(request('owner', 'org-b'), params)).status).toBe(404);
    expect(sendInvoiceEmail).not.toHaveBeenCalled();
  });

  it('rejects a missing membership', async () => {
    vi.mocked(prisma.userOrganization.findFirst).mockResolvedValue(null);
    expect((await POST(request(), params)).status).toBe(403);
    expect(sendInvoiceEmail).not.toHaveBeenCalled();
    expect(prisma.salesInvoice.findFirst).not.toHaveBeenCalled();
  });
});
