/**
 * Tests for the `journal-entries/[id]` PUT path's Prisma.Decimal arithmetic.
 *
 * Background: this route used to do bare `Number(line.debit) || 0` and sum
 * with floats, so a legitimate balanced entry could trip the unbalanced
 * guard due to IEEE-754 drift (e.g. 33.33 + 33.33 + 33.34 != 100). The
 * fix routes line amounts through `Prisma.Decimal` end-to-end, which sums
 * exactly after rounding each line to its stored precision.
 *
 * The credit-note / debit-note POST balance tests that used to live here
 * were removed when the lifecycle fix (#22) moved their JE posting from POST
 * to the DRAFT → APPLIED transition; that flow is now covered by
 * `notes-lifecycle.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';

// This suite isolates decimal arithmetic. Real control-account refusals and
// rollback are covered by control-close-policy.int.test.ts against PostgreSQL.
vi.mock('@/lib/control-account-guard', () => ({ assertNoDirectControlPosting: vi.fn(async () => undefined) }));

let putExistingEntry: { id: string; status: string; organizationId: string; lines: { accountId: string }[] } | null = null;
const putUpdates: Record<string, unknown>[] = [];

const txStub = () => ({
  auditLog: { create: vi.fn().mockResolvedValue({}) },
  $executeRaw: vi.fn().mockResolvedValue(0),
  // assertPeriodOpen's closed-fiscal-year read finds none; other reads get the
  // numbering row.
  $queryRaw: vi.fn(async (strings: TemplateStringsArray) =>
    strings.join('?').includes('"FiscalYearClose"') ? [] : [{ max_seq: 99 }]),
  // assertPeriodOpen also reads the org's transaction-date window; null is
  // "never configured", so it restricts nothing.
  organization: { findUnique: vi.fn().mockResolvedValue({ transactionDatePolicy: null }) },
  // POSTED edits now resolve the period by date (assertPeriodOpen); null = no
  // period defined for the date, which is allowed.
  accountingPeriod: { findFirst: vi.fn(async () => null) },
  journalEntry: {
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      putUpdates.push(data);
      return { id: 'je-put-1', ...data };
    }),
    findFirst: vi.fn(async () => putExistingEntry),
  },
  journalLine: {
    createMany: vi.fn(async ({ data }: { data: Record<string, unknown>[] }) => ({ count: data.length })),
    deleteMany: vi.fn(async () => ({ count: 0 })),
  },
});

vi.mock('@/lib/prisma', () => ({
  prisma: {
    journalEntry: {
      findFirst: vi.fn(async () => putExistingEntry),
    },
    account: {
      findMany: vi.fn(async () => [
        { id: 'acc-expense', isPostable: true, isActive: true },
        { id: 'acc-cash', isPostable: true, isActive: true },
      ]),
    },
    $transaction: vi.fn(async (cb: (tx: ReturnType<typeof txStub>) => Promise<unknown>) => cb(txStub())),
  },
}));

vi.mock('@/lib/cors', () => ({
  withCors: (res: Response) => res,
  corsPreflightResponse: () => new Response(null, { status: 204 }),
  CORS_HEADERS: {},
}));

vi.mock('@/lib/api-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-utils')>();
  return { ...actual, logAudit: vi.fn() };
});

vi.mock('@/lib/account-postings', () => ({
  syncAccountPostingFlags: vi.fn(async () => undefined),
}));

import { PUT as updateJournalEntry } from '../journal-entries/[id]/route';

function makePutReq(id: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/journal-entries/${id}`, {
    method: 'PUT',
    headers: { 'x-org-id': 'org-1', 'x-user-id': 'u1', 'x-role-type': 'ADMIN', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  putUpdates.length = 0;
  putExistingEntry = null;
  vi.clearAllMocks();
});

describe('PUT /api/v1/journal-entries/[id] — Prisma.Decimal arithmetic on edit', () => {
  it('balances under sub-cent float drift that bare-Number arithmetic would reject', async () => {
    putExistingEntry = {
      id: 'je-existing',
      status: 'DRAFT',
      organizationId: 'org-1',
      lines: [{ accountId: 'acc-expense' }],
    };
    // The lines below sum-as-Decimal to 100.00 / 100.00 exactly. Under the
    // pre-fix bare-Number arithmetic, JS would compute the credit sum as
    // 100.00000000000001 and trip the unbalanced guard. With Prisma.Decimal,
    // the sum is exact and the entry passes.
    const res = await updateJournalEntry(
      makePutReq('je-existing', {
        date: '2026-05-01',
        memo: 'Adjustment',
        source: 'ADJUSTMENT',
        status: 'DRAFT',
        lines: [
          { accountId: 'acc-expense', debit: '100.00', credit: 0 },
          { accountId: 'acc-cash', debit: 0, credit: '33.33' },
          { accountId: 'acc-cash', debit: 0, credit: '33.33' },
          { accountId: 'acc-cash', debit: 0, credit: '33.34' },
        ],
      }),
      { params: Promise.resolve({ id: 'je-existing' }) },
    );

    expect(res.status).toBe(200);
    const update = putUpdates[0];
    expect(String(update.totalDebit)).toBe('100');
    expect(String(update.totalCredit)).toBe('100');
  });

  it('rejects a draft edit whose debits only balance before rounding', async () => {
    putExistingEntry = {
      id: 'je-existing',
      status: 'DRAFT',
      organizationId: 'org-1',
      lines: [{ accountId: 'acc-expense' }],
    };
    const res = await updateJournalEntry(
      makePutReq('je-existing', {
        date: '2026-05-01',
        memo: 'Bad',
        source: 'ADJUSTMENT',
        status: 'DRAFT',
        lines: [
          { accountId: 'acc-expense', debit: '0.005', credit: 0 },
          { accountId: 'acc-expense', debit: '0.005', credit: 0 },
          { accountId: 'acc-cash', debit: 0, credit: '0.01' },
        ],
      }),
      { params: Promise.resolve({ id: 'je-existing' }) },
    );

    expect(res.status).toBe(422);
    expect(putUpdates).toHaveLength(0);
  });

  it('preserves precision on Decimal-shaped string inputs', async () => {
    putExistingEntry = {
      id: 'je-existing',
      status: 'DRAFT',
      organizationId: 'org-1',
      lines: [{ accountId: 'acc-expense' }],
    };
    const res = await updateJournalEntry(
      makePutReq('je-existing', {
        date: '2026-05-01',
        memo: 'Decimal',
        source: 'ADJUSTMENT',
        status: 'POSTED',
        lines: [
          { accountId: 'acc-expense', debit: '900719925474099.13', credit: 0 },
          { accountId: 'acc-cash', debit: 0, credit: '900719925474099.13' },
        ],
      }),
      { params: Promise.resolve({ id: 'je-existing' }) },
    );

    expect(res.status).toBe(200);
    const update = putUpdates[0];
    // totalDebit / totalCredit must be Prisma.Decimal preserving full precision.
    expect(Prisma.Decimal.isDecimal(update.totalDebit)).toBe(true);
    expect(String(update.totalDebit)).toBe('900719925474099.13');
    expect(String(update.totalCredit)).toBe('900719925474099.13');
  });
});
