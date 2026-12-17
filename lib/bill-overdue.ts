import type { Bill, BillStatus, Prisma } from '@prisma/client';

const DUE_STATUSES: BillStatus[] = ['OPEN', 'OVERDUE'];

// Compare date-only due dates with the start of today's Jakarta business date,
// represented as UTC midnight like the stored due dates.
export function deriveBillStatus(bill: Pick<Bill, 'status' | 'dueDate' | 'totalAmount'>, today: Date): BillStatus {
  if (!DUE_STATUSES.includes(bill.status)) return bill.status;
  return bill.dueDate && bill.dueDate < today && Number(bill.totalAmount) > 0 ? 'OVERDUE' : 'OPEN';
}

export function billStatusWhere(status: BillStatus, today: Date): Prisma.BillWhereInput {
  if (status === 'OVERDUE') {
    return { status: { in: DUE_STATUSES }, dueDate: { lt: today }, totalAmount: { gt: 0 } };
  }
  if (status === 'OPEN') {
    return {
      status: { in: DUE_STATUSES },
      OR: [{ dueDate: null }, { dueDate: { gte: today } }, { totalAmount: { lte: 0 } }],
    };
  }
  return { status };
}
