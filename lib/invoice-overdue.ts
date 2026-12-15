import type { Prisma } from '@prisma/client';
import { accountingDay } from './accounting-date';

/**
 * Invoices are never moved to OVERDUE by a write: nothing runs when a due date
 * passes. "Overdue" is therefore derived on read — an open invoice (SENT, or a
 * legacy stored OVERDUE) whose due date is before today's business day
 * (Asia/Jakarta) is overdue; otherwise it is sent. Stored statuses are left as
 * they are, so posting, settlement and void rules see what they always saw.
 */
const OPEN_STATUSES = ['SENT', 'OVERDUE'] as const;

/** Start of today's business day as an instant; a due date before it has passed. */
export function overdueCutoff(now: Date = new Date()): Date {
  return new Date(`${accountingDay(now)}T00:00:00.000+07:00`);
}

export function deriveInvoiceStatus<S extends string>(
  status: S, dueDate: Date | string | null | undefined, now: Date = new Date(),
): S | 'SENT' | 'OVERDUE' {
  if (!(OPEN_STATUSES as readonly string[]).includes(status) || !dueDate) return status;
  const due = dueDate instanceof Date ? dueDate : new Date(dueDate);
  if (Number.isNaN(due.getTime())) return status;
  return due < overdueCutoff(now) ? 'OVERDUE' : 'SENT';
}

export function withDerivedInvoiceStatus<T extends { status: string; dueDate?: Date | string | null }>(
  invoice: T, now: Date = new Date(),
): T {
  const status = deriveInvoiceStatus(invoice.status, invoice.dueDate, now);
  return status === invoice.status ? invoice : { ...invoice, status };
}

/** Where-clause for a status filter, matching what `deriveInvoiceStatus` shows. */
export function invoiceStatusWhere(status: string, now: Date = new Date()): Prisma.SalesInvoiceWhereInput {
  const cutoff = overdueCutoff(now);
  if (status === 'OVERDUE') {
    return { status: { in: [...OPEN_STATUSES] }, OR: [{ dueDate: { lt: cutoff } }, { dueDate: null, status: 'OVERDUE' }] };
  }
  if (status === 'SENT') {
    return { status: { in: [...OPEN_STATUSES] }, OR: [{ dueDate: { gte: cutoff } }, { dueDate: null, status: 'SENT' }] };
  }
  return { status: status as Prisma.EnumInvoiceStatusFilter['equals'] };
}
