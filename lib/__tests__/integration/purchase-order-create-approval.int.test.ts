import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST } from '@/src/app/api/v1/purchase-orders/route';
import { prisma, createTestOrg, createVendor, cleanupOrg, disconnect } from './harness';

afterAll(disconnect);

async function submitter(orgId: string) {
  const user = await prisma.user.create({
    data: { email: `po-${randomUUID()}@test.local`, fullName: 'PO submitter', passwordHash: 'x', status: 'ACTIVE' },
    select: { id: true },
  });
  return user.id;
}

const create = (orgId: string, userId: string, body: Record<string, unknown>) => POST(new NextRequest('http://localhost/purchase-orders', {
  method: 'POST',
  headers: { 'x-org-id': orgId, 'x-user-id': userId, 'x-role-type': 'ADMIN', 'content-type': 'application/json' },
  body: JSON.stringify(body),
}));

const po = (vendorId: string, status: string) => ({
  vendorId, date: '2026-06-01', status,
  lines: [{ description: 'Approval test line', quantity: 1, price: 1000, unit: 'PCS' }],
});

describe('creating a purchase order as approved', () => {
  it('is held at PENDING_APPROVAL with an open request when purchase orders need approval', async () => {
    const { orgId } = await createTestOrg();
    const userId = await submitter(orgId);
    try {
      await prisma.organization.update({ where: { id: orgId }, data: { approvalRequirements: { ap_pos: true } } });
      const vendorId = await createVendor(orgId);
      const res = await create(orgId, userId, po(vendorId, 'APPROVED'));
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.status).toBe('PENDING_APPROVAL');
      const requests = await prisma.approvalRequest.findMany({ where: { organizationId: orgId, documentType: 'PURCHASE_ORDER', documentId: body.id } });
      expect(requests).toEqual([expect.objectContaining({ status: 'PENDING', requestedById: userId })]);
    } finally {
      await prisma.approvalRequest.deleteMany({ where: { organizationId: orgId } });
      await cleanupOrg(orgId);
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
  });

  it('stays APPROVED without a request when approval is not required, and drafts are never routed', async () => {
    const { orgId } = await createTestOrg();
    const userId = await submitter(orgId);
    try {
      const vendorId = await createVendor(orgId);
      const approved = await (await create(orgId, userId, po(vendorId, 'APPROVED'))).json();
      expect(approved.status).toBe('APPROVED');
      await prisma.organization.update({ where: { id: orgId }, data: { approvalRequirements: { ap_pos: true } } });
      const draft = await (await create(orgId, userId, po(vendorId, 'DRAFT'))).json();
      expect(draft.status).toBe('DRAFT');
      expect(await prisma.approvalRequest.count({ where: { organizationId: orgId } })).toBe(0);
    } finally {
      await prisma.approvalRequest.deleteMany({ where: { organizationId: orgId } });
      await cleanupOrg(orgId);
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
  });
});
