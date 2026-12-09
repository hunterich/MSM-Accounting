/**
 * Document numbers are unique per company. nextNumber must continue each
 * company's own PREFIX-#### sequence, ignore manual numbers in other shapes,
 * and never fail because some number has a long numeric part.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { nextNumber } from '../../api-utils';
import { cleanupOrg, createCustomer, createTestOrg, disconnect, prisma } from './harness';

afterAll(disconnect);

const next = (table: string, field: string, prefix: string, orgId: string) =>
  prisma.$transaction((tx) => nextNumber(tx, table, field, prefix, orgId));

describe('nextNumber', () => {
  it('continues each company’s own sequence and ignores long or manual numbers', async () => {
    const a = await createTestOrg();
    const b = await createTestOrg();
    try {
      // Another company holds a 13-digit employee number (it overflowed INTEGER before).
      await prisma.employee.create({ data: { organizationId: b.orgId, employeeNo: 'EMP-1796790864289', name: 'Other company', joinDate: new Date('2026-01-01') } });
      await prisma.employee.create({ data: { organizationId: a.orgId, employeeNo: 'EMP-0007', name: 'A seven', joinDate: new Date('2026-01-01') } });
      await prisma.employee.create({ data: { organizationId: a.orgId, employeeNo: 'EMP/2026/0099', name: 'Manual', joinDate: new Date('2026-01-01') } });
      expect(await next('Employee', 'employeeNo', 'EMP', a.orgId)).toBe('EMP-0008');
      expect(await next('Employee', 'employeeNo', 'EMP', b.orgId)).toBe('EMP-1796790864290');

      // AR receipts and POS payments share a table but keep separate sequences.
      const customerId = await createCustomer(a.orgId);
      const receipt = { organizationId: a.orgId, customerId, date: new Date('2026-07-01'), method: 'CASH', status: 'COMPLETED', totalAmount: 1 } as const;
      await prisma.aRPayment.create({ data: { ...receipt, number: 'ARP-0004' } });
      await prisma.aRPayment.create({ data: { ...receipt, number: 'POS-PAY-0041' } });
      expect(await next('ARPayment', 'number', 'ARP', a.orgId)).toBe('ARP-0005');
      expect(await next('ARPayment', 'number', 'POS-PAY', a.orgId)).toBe('POS-PAY-0042');
      expect(await next('ARPayment', 'number', 'ARP', b.orgId)).toBe('ARP-0001');
    } finally {
      await cleanupOrg(a.orgId);
      await cleanupOrg(b.orgId);
    }
  });
});
