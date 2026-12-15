import { describe, expect, it } from 'vitest';
import { deriveInvoiceStatus, invoiceStatusWhere, overdueCutoff, withDerivedInvoiceStatus } from '../invoice-overdue';

// 2026-12-15 08:00 in Jakarta.
const now = new Date('2026-12-15T01:00:00Z');

describe('invoice overdue derivation', () => {
  it('cuts off at the start of the Jakarta business day', () => {
    expect(overdueCutoff(now).toISOString()).toBe('2026-12-14T17:00:00.000Z');
    // 23:30 UTC on the 14th is already the 15th in Jakarta.
    expect(overdueCutoff(new Date('2026-12-14T23:30:00Z')).toISOString()).toBe('2026-12-14T17:00:00.000Z');
  });

  it('marks a sent invoice overdue once its due date has passed', () => {
    expect(deriveInvoiceStatus('SENT', new Date('2026-12-14T00:00:00Z'), now)).toBe('OVERDUE');
    expect(deriveInvoiceStatus('SENT', '2026-12-15T00:00:00.000Z', now)).toBe('SENT');
    expect(deriveInvoiceStatus('SENT', null, now)).toBe('SENT');
  });

  it('puts a stored OVERDUE invoice back to sent when its due date is extended', () => {
    expect(deriveInvoiceStatus('OVERDUE', new Date('2027-01-10T00:00:00Z'), now)).toBe('SENT');
    expect(deriveInvoiceStatus('OVERDUE', null, now)).toBe('OVERDUE');
  });

  it('never touches drafts, paid, void or pending invoices', () => {
    const past = new Date('2026-01-01T00:00:00Z');
    for (const status of ['DRAFT', 'PAID', 'VOID', 'PENDING_APPROVAL']) {
      expect(deriveInvoiceStatus(status, past, now)).toBe(status);
    }
  });

  it('returns the same object when nothing changes', () => {
    const row = { status: 'PAID', dueDate: new Date('2026-01-01T00:00:00Z') };
    expect(withDerivedInvoiceStatus(row, now)).toBe(row);
    expect(withDerivedInvoiceStatus({ status: 'SENT', dueDate: row.dueDate }, now).status).toBe('OVERDUE');
  });

  it('filters by the derived status', () => {
    const cutoff = new Date('2026-12-14T17:00:00.000Z');
    expect(invoiceStatusWhere('OVERDUE', now)).toEqual({
      status: { in: ['SENT', 'OVERDUE'] },
      OR: [{ dueDate: { lt: cutoff } }, { dueDate: null, status: 'OVERDUE' }],
    });
    expect(invoiceStatusWhere('SENT', now)).toEqual({
      status: { in: ['SENT', 'OVERDUE'] },
      OR: [{ dueDate: { gte: cutoff } }, { dueDate: null, status: 'SENT' }],
    });
    expect(invoiceStatusWhere('PAID', now)).toEqual({ status: 'PAID' });
  });
});
