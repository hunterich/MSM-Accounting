// Issue #237 item 1: AuditLog is append-only at the database level, and a
// financial route's audit row commits or rolls back with the business change.
import { afterAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST as closePeriod } from '@/src/app/api/v1/accounting-periods/[id]/close/route';
import { POST as cancelSubscription } from '@/src/app/api/v1/subscriptions/[id]/cancel/route';
import { prisma, createTestOrg, cleanupOrg, disconnect, createCustomer } from './harness';

afterAll(disconnect);

async function newUser() {
  return prisma.user.create({ data: { email: `${randomUUID()}@test.local`, fullName: 'Audit QA' } });
}

it('refuses to update or delete an audit row', async () => {
  const org = await createTestOrg();
  const user = await newUser();
  try {
    const row = await prisma.auditLog.create({
      data: { organizationId: org.orgId, actorId: user.id, entityType: 'Test', entityId: 'x', action: 'CREATE' },
    });

    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { action: 'DELETE' } }))
      .rejects.toThrow(/append-only/);
    // Clearing the actor while the user still exists would hide who acted.
    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { actorId: null } }))
      .rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.deleteMany({ where: { organizationId: org.orgId } })).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRaw`UPDATE "AuditLog" SET "payload" = '{}'::jsonb WHERE "id" = ${row.id}`)
      .rejects.toThrow(/append-only/);

    const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.action).toBe('CREATE');
    expect(after.actorId).toBe(user.id);
  } finally {
    await cleanupOrg(org.orgId);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});

it('still lets a deleted user and a deleted organisation cascade', async () => {
  const org = await createTestOrg();
  const user = await newUser();
  const row = await prisma.auditLog.create({
    data: { organizationId: org.orgId, actorId: user.id, entityType: 'Test', entityId: 'y', action: 'UPDATE', payload: { a: 1 } },
  });

  await prisma.user.delete({ where: { id: user.id } });
  const orphaned = await prisma.auditLog.findUniqueOrThrow({ where: { id: row.id } });
  expect(orphaned.actorId).toBeNull();
  expect(orphaned.payload).toEqual({ a: 1 });

  await prisma.organization.delete({ where: { id: org.orgId } });
  expect(await prisma.auditLog.count({ where: { organizationId: org.orgId } })).toBe(0);
});

it('refuses to change a user or organisation id that has audit rows', async () => {
  const org = await createTestOrg();
  const user = await newUser();
  try {
    await prisma.auditLog.create({
      data: { organizationId: org.orgId, actorId: user.id, entityType: 'Test', entityId: 'z', action: 'CREATE' },
    });
    // ON UPDATE RESTRICT: a foreign-key error, not a cascade into the trail.
    await expect(prisma.$executeRaw`UPDATE "User" SET "id" = ${randomUUID()} WHERE "id" = ${user.id}`)
      .rejects.toThrow(/foreign key|AuditLog_actorId_fkey/i);
    await expect(prisma.$executeRaw`UPDATE "Organization" SET "id" = ${randomUUID()} WHERE "id" = ${org.orgId}`)
      .rejects.toThrow(/foreign key|AuditLog_organizationId_fkey/i);
    expect(await prisma.auditLog.count({ where: { organizationId: org.orgId, actorId: user.id } })).toBe(1);
  } finally {
    await cleanupOrg(org.orgId);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});

it('writes exactly one cancel audit row when two cancels race', async () => {
  const org = await createTestOrg();
  const user = await newUser();
  try {
    const customerId = await createCustomer(org.orgId);
    const plan = await prisma.subscriptionPlan.create({
      data: { organizationId: org.orgId, name: `Plan ${randomUUID().slice(0, 8)}`, price: 300000, interval: 'MONTHLY' },
    });
    const sub = await prisma.subscription.create({
      data: {
        organizationId: org.orgId, customerId, planId: plan.id, status: 'ACTIVE',
        startDate: new Date('2026-12-01'), currentPeriodStart: new Date('2026-12-01'), currentPeriodEnd: new Date('2026-12-31'),
      },
    });
    const headers = { 'x-org-id': org.orgId, 'x-user-id': user.id, 'x-role-type': 'ADMIN', 'content-type': 'application/json' };
    const cancel = () => cancelSubscription(
      new NextRequest(`http://localhost/api/v1/subscriptions/${sub.id}/cancel`, { method: 'POST', headers }),
      { params: Promise.resolve({ id: sub.id }) },
    );

    const statuses = (await Promise.all([cancel(), cancel()])).map((res) => res.status).sort();
    expect(statuses).toEqual([200, 422]);
    expect((await prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('CANCELLED');
    const rows = await prisma.auditLog.findMany({ where: { organizationId: org.orgId, entityType: 'Subscription', entityId: sub.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].actorId).toBe(user.id);
  } finally {
    await prisma.subscription.deleteMany({ where: { organizationId: org.orgId } });
    await cleanupOrg(org.orgId);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});

it('writes the period-close audit row in the same transaction as the close', async () => {
  const org = await createTestOrg();
  const user = await newUser();
  try {
    const period = await prisma.accountingPeriod.create({
      data: { organizationId: org.orgId, name: 'AUDIT-QA', startDate: new Date('2031-01-01'), endDate: new Date('2031-01-31T23:59:59Z'), status: 'OPEN' },
    });
    const headers = { 'x-org-id': org.orgId, 'x-user-id': user.id, 'x-role-type': 'ADMIN', 'content-type': 'application/json' };
    const call = () => closePeriod(
      new NextRequest('http://localhost/api/v1/accounting-periods/close', { method: 'POST', headers }),
      { params: Promise.resolve({ id: period.id }) },
    );

    const ok = await call();
    expect(ok.status, await ok.clone().text()).toBe(200);
    const rows = await prisma.auditLog.findMany({ where: { organizationId: org.orgId, entityType: 'AccountingPeriod', entityId: period.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].actorId).toBe(user.id);

    // A refused close (already closed) leaves no audit row behind.
    const again = await call();
    expect(again.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.auditLog.count({ where: { organizationId: org.orgId, entityType: 'AccountingPeriod', entityId: period.id } })).toBe(1);
  } finally {
    await cleanupOrg(org.orgId);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  }
});
