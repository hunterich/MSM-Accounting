import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ upsert: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { billingRunSummary: { upsert: mocks.upsert } } }));
import { billingFailureMessage, recordBillingRun } from '../billing-run-summary';

beforeEach(() => { vi.resetAllMocks(); mocks.upsert.mockResolvedValue({}); });

it('records generated documents and redacts raw failure text', async () => {
  const result = { generated: 1, invoices: [{ invoiceId: 'i1', invoiceNumber: 'INV-1' }],
    errors: [{ templateId: 't1', error: 'Accounting period "secret" is closed/locked' }] };
  expect(await recordBillingRun('org-a', 'recurring-invoices', async () => result)).toBe(result);
  const args = mocks.upsert.mock.calls[0][0];
  expect(args.where.organizationId_kind).toEqual({ organizationId: 'org-a', kind: 'recurring-invoices' });
  expect(args.update).toMatchObject({ generated: 1, errorCount: 1, details: {
    invoices: [{ invoiceId: 'i1', invoiceNumber: 'INV-1' }],
    errors: [{ sourceId: 't1', message: 'Accounting period is closed or locked.' }],
  } });
  expect(JSON.stringify(args)).not.toContain('secret');
});

it('keeps the previous activity after an empty sweep', async () => {
  await recordBillingRun('org-a', 'subscriptions', async () => ({ generated: 0, errors: [], invoices: [] }));
  expect(mocks.upsert.mock.calls[0][0].update).toEqual({ lastCheckedAt: expect.any(Date) });
});

it('records a fatal failure and still propagates it', async () => {
  const failure = new Error('Inactive or unavailable item: private name');
  await expect(recordBillingRun('org-a', 'subscriptions', async () => { throw failure; })).rejects.toBe(failure);
  expect(mocks.upsert.mock.calls[0][0].update).toMatchObject({ errorCount: 1, details: { errors: [{ message: 'An item is inactive or unavailable.' }] } });
});

it('does not turn successful billing into a failed request when recording fails', async () => {
  mocks.upsert.mockRejectedValue(new Error('storage unavailable'));
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const result = { generated: 1, errors: [] };
  expect(await recordBillingRun('org-a', 'subscriptions', async () => result)).toBe(result);
  log.mockRestore();
});

it('does not save raw unknown errors', () => {
  expect(billingFailureMessage('DATABASE_URL=secret')).toBe('Generation failed. Check the document settings and retry.');
});

it('bounds stored details while retaining the total counts', async () => {
  const invoices = Array.from({ length: 70 }, (_, index) => ({ invoiceId: `i${index}`, invoiceNumber: `INV-${index}` }));
  const errors = Array.from({ length: 80 }, (_, index) => ({ templateId: `t${index}`, error: 'failed' }));
  await recordBillingRun('org-a', 'recurring-invoices', async () => ({ generated: 70, invoices, errors }));
  const saved = mocks.upsert.mock.calls[0][0].update;
  expect(saved.generated).toBe(70);
  expect(saved.errorCount).toBe(80);
  expect(saved.details.invoices).toHaveLength(50);
  expect(saved.details.errors).toHaveLength(50);
});
