import { afterAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/src/app/api/v1/bank-statements/[lineId]/candidates/route';
import { PUT as matchLine } from '@/src/app/api/v1/bank-statements/[lineId]/route';
import { prisma, createTestOrg, cleanupOrg, disconnect } from './harness';

afterAll(disconnect);
const headers = (orgId: string) => ({ 'x-org-id': orgId, 'x-user-id': 'test', 'x-role-type': 'ADMIN', 'content-type': 'application/json' });
async function cleanFixture(orgId: string) {
  await prisma.bankStatement.deleteMany({ where: { organizationId: orgId } });
  await prisma.bankTransaction.deleteMany({ where: { organizationId: orgId } });
  await cleanupOrg(orgId);
}

const date = new Date('2026-06-01T00:00:00Z');
const search = (orgId: string, lineId: string, query = {}) => GET(
  new NextRequest(`http://localhost/candidates?${new URLSearchParams(query)}`, { headers: headers(orgId) }),
  { params: Promise.resolve({ lineId }) },
);
const account = (orgId: string, name: string) => prisma.bankAccount.create({ data: { organizationId: orgId, name } });
const statement = (orgId: string, bankAccountId: string, amount: number) => prisma.bankStatement.create({
  data: { organizationId: orgId, bankAccountId, filename: 'test.csv', lines: { create: [{ date, description: 'Payout', amount }] } },
  include: { lines: true },
});
const match = (orgId: string, lineId: string, matchedTxId: string) => matchLine(
  new NextRequest('http://localhost/line', {
    method: 'PUT', headers: headers(orgId), body: JSON.stringify({ action: 'match', matchedTxId }),
  }),
  { params: Promise.resolve({ lineId }) },
);

describe('manual bank statement candidates', () => {
  it('can browse and find an exact reference beyond the newest 50 without leaking other accounts or companies', async () => {
    const org = await createTestOrg();
    const otherOrg = await createTestOrg();
    try {
      const bank = await account(org.orgId, 'Bank');
      const otherBank = await account(org.orgId, 'Other bank');
      const otherCompanyBank = await account(otherOrg.orgId, 'Other company bank');
      const base = { organizationId: org.orgId, bankAccountId: bank.id, description: 'Receipt', amount: 100, type: 'INCOME' as const };
      await prisma.bankTransaction.createMany({ data: Array.from({ length: 50 }, (_, i) => ({ ...base, date: new Date(+date + 86400000), reference: `newer-${i}` })) });
      const oldest = await prisma.bankTransaction.create({ data: { ...base, date, reference: 'TARGET-001' } });
      const wrongAccount = await prisma.bankTransaction.create({ data: { ...base, date, bankAccountId: otherBank.id, reference: 'TARGET-001' } });
      await prisma.bankTransaction.create({ data: { ...base, date, organizationId: otherOrg.orgId, bankAccountId: otherCompanyBank.id, reference: 'TARGET-001' } });
      await prisma.bankTransaction.create({ data: { ...base, date, reference: 'TARGET-001', amount: 79 } });
      await prisma.bankTransaction.create({ data: { ...base, date, reference: 'TARGET-001', status: 'MATCHED' } });
      const imported = await statement(org.orgId, bank.id, 100);
      const id = imported.lines[0].id;

      const first = await (await search(org.orgId, id)).json();
      const second = await (await search(org.orgId, id, { after: first.nextCursor })).json();
      const third = await (await search(org.orgId, id, { after: second.nextCursor })).json();
      expect(first.data).toHaveLength(25);
      expect(second.data).toHaveLength(25);
      expect(third.data.map((tx: { id: string }) => tx.id)).toEqual([oldest.id]);
      expect(third.nextCursor).toBeNull();
      const lookup = await (await search(org.orgId, id, { search: 'target-001', date: '2026-06-01' })).json();
      expect(lookup.data).toEqual([expect.objectContaining({ id: oldest.id, amount: '100.00' })]);
      expect((await search(org.orgId, id, { after: wrongAccount.id })).status).toBe(400);
      expect((await search(otherOrg.orgId, id)).status).toBe(404);
    } finally {
      await cleanFixture(otherOrg.orgId);
      await cleanFixture(org.orgId);
    }
  });

  it('shows a transfer only for the correct signed, available leg and does not use base amount when posted cash differs', async () => {
    const org = await createTestOrg();
    try {
      const source = await account(org.orgId, 'Wallet');
      const destination = await account(org.orgId, 'Bank');
      const transfer = await prisma.bankTransaction.create({
        data: { organizationId: org.orgId, bankAccountId: source.id, toBankAccountId: destination.id, type: 'TRANSFER', amount: 100, date, description: 'Payout' },
      });
      const debit = await statement(org.orgId, source.id, -100);
      const credit = await statement(org.orgId, destination.id, 100);
      const wrongSign = await statement(org.orgId, destination.id, -100);
      const differentCash = await prisma.bankTransaction.create({
        data: { organizationId: org.orgId, bankAccountId: destination.id, type: 'INCOME', amount: 100, cashAmount: 111, date, description: 'Taxable receipt' },
      });
      const actualCash = await statement(org.orgId, destination.id, 111);
      expect((await (await search(org.orgId, debit.lines[0].id)).json()).data).toEqual([expect.objectContaining({ id: transfer.id, amount: '-100.00' })]);
      expect((await (await search(org.orgId, wrongSign.lines[0].id)).json()).data).toEqual([]);
      expect((await (await search(org.orgId, actualCash.lines[0].id)).json()).data).toEqual([expect.objectContaining({ id: differentCash.id, amount: '111.00' })]);
      expect((await match(org.orgId, debit.lines[0].id, transfer.id)).status).toBe(200);
      expect((await (await search(org.orgId, credit.lines[0].id)).json()).data).toEqual([expect.objectContaining({ id: transfer.id, amount: '100.00' })]);
      const usedLeg = await statement(org.orgId, source.id, -100);
      expect((await (await search(org.orgId, usedLeg.lines[0].id)).json()).data).toEqual([]);
    } finally { await cleanFixture(org.orgId); }
  });
});
