import type { Prisma } from '@prisma/client';
import { nextNumber } from './api-utils';
import { postArPaymentIfNeeded } from './payment-posting';

export async function createMarketplaceReceipt(tx: Prisma.TransactionClient, input: {
  orgId: string;
  connectionId: string;
  orderNo: string;
  invoiceId: string;
  customerId: string;
  date: Date;
  total: Prisma.Decimal;
  depositAccountId: string | null;
}) {
  const number = await nextNumber(tx, 'ARPayment', 'number', 'ARP', input.orgId);
  const payment = await tx.aRPayment.create({
    data: {
      organizationId: input.orgId,
      number,
      customerId: input.customerId,
      date: input.date,
      method: 'BANK_TRANSFER',
      status: 'COMPLETED',
      source: 'MARKETPLACE_IMPORT',
      ecommerceConnectionId: input.connectionId,
      marketplaceOrderNo: input.orderNo,
      depositAccountId: input.depositAccountId ?? undefined,
      totalAmount: input.total,
      allocations: { create: [{ invoiceId: input.invoiceId, amountApplied: input.total }] },
    },
    select: { id: true },
  });
  await postArPaymentIfNeeded(tx, input.orgId, payment.id, {}, input.depositAccountId ? {
    source: 'MARKETPLACE_HOLDING',
    accountId: input.depositAccountId,
  } : undefined);
  await tx.salesInvoice.update({ where: { id: input.invoiceId }, data: { status: 'PAID' } });
  return payment;
}
