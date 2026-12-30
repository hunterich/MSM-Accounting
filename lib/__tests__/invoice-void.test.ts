/**
 * voidInvoice reverses the invoice's AR + COGS journal entries (resolved by
 * memo), un-consumes the sold stock, and marks the invoice VOID. Refuses
 * unposted, already-void, paid, receipt-allocated or returned invoices, and non-zero
 * invoices that have no sales posting of their own to reverse.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('../reverse-journal-entry', () => ({ reverseJournalEntry: vi.fn(async () => ({ id: 'je-rev', entryNo: 'JE-REV' })) }));
vi.mock('../period-guard', () => ({ assertPeriodOpen: vi.fn(async () => undefined) }));
vi.mock('../inventory-costing', () => ({ restoreConsumedLayers: vi.fn(async () => 400) }));

import { reverseJournalEntry } from '../reverse-journal-entry';
import { assertPeriodOpen } from '../period-guard';
import { restoreConsumedLayers } from '../inventory-costing';
import { voidInvoice } from '../invoice-void';

const DATE = new Date('2026-06-20');

function makeTx(invoice: any, entries: any[] = []) {
  return {
    $queryRaw: vi.fn(async () => []),
    salesInvoice: {
      findFirst: vi.fn(async () => invoice),
      // Claim-first guard: updateMany returns the affected count (1 = winner).
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    journalEntry: { findMany: vi.fn(async () => entries) },
    salesOrder: { updateMany: vi.fn(async () => ({ count: 0 })) },
  };
}
const sent = (over: any = {}) => ({ id: 'inv-1', number: 'INV-0001', status: 'SENT', totalAmount: 1000, paymentAllocations: [], ...over });

describe('voidInvoice', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reverses every posting entry, un-consumes stock, and marks VOID', async () => {
    const tx = makeTx(sent(), [{ id: 'je-ar', memo: 'Sales recognition: INV-0001' }, { id: 'je-cogs', memo: 'COGS auto-post: INV-0001' }]);
    await voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE });

    expect(assertPeriodOpen).toHaveBeenCalledWith(tx, 'org-a', DATE);
    expect(tx.journalEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'POSTED', memo: { in: ['Sales recognition: INV-0001', 'COGS auto-post: INV-0001'] } }),
      }),
    );
    expect(reverseJournalEntry).toHaveBeenCalledTimes(2);
    expect(reverseJournalEntry).toHaveBeenCalledWith(tx, 'je-ar', { date: DATE, memo: 'Void invoice: INV-0001' });
    expect(reverseJournalEntry).toHaveBeenCalledWith(tx, 'je-cogs', { date: DATE, memo: 'Void invoice: INV-0001' });
    expect(restoreConsumedLayers).toHaveBeenCalledWith(tx, 'org-a', 'SALES', 'inv-1', DATE);
    // VOID is claimed atomically (updateMany guarded by status != VOID).
    expect((tx.salesInvoice.updateMany as any).mock.calls[0][0]).toMatchObject({
      where: expect.objectContaining({ status: { not: 'VOID' } }),
      data: { status: 'VOID' },
    });
    // A sales order converted into this invoice is handed back for re-invoicing.
    expect(tx.salesOrder.updateMany).toHaveBeenCalledWith({
      where: { organizationId: 'org-a', invoiceId: 'inv-1', status: 'INVOICED' },
      data: { status: 'CONFIRMED', invoiceId: null },
    });
  });

  it('refuses an invoice with a sales return — void or delete the return first', async () => {
    const tx = makeTx(sent({ salesReturns: [{ id: 'srn-1' }] }), [{ id: 'je-ar', memo: 'Sales recognition: INV-0001' }]);
    await expect(voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE })).rejects.toThrow(/sales returns/i);
    expect(tx.salesInvoice.updateMany).not.toHaveBeenCalled();
    expect(restoreConsumedLayers).not.toHaveBeenCalled();
    expect(reverseJournalEntry).not.toHaveBeenCalled();
  });

  it('throws 404 when the invoice does not exist', async () => {
    const tx = makeTx(null);
    await expect(voidInvoice(tx as never, 'org-a', 'nope', { date: DATE })).rejects.toThrow(/not found/i);
    expect(reverseJournalEntry).not.toHaveBeenCalled();
  });

  it('refuses an already-voided invoice', async () => {
    const tx = makeTx(sent({ status: 'VOID' }));
    await expect(voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE })).rejects.toThrow(/already void/i);
  });

  it('refuses a draft invoice — delete it instead', async () => {
    const tx = makeTx(sent({ status: 'DRAFT' }));
    await expect(voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE })).rejects.toThrow(/not posted|delete/i);
    expect(restoreConsumedLayers).not.toHaveBeenCalled();
  });

  it('refuses a paid invoice', async () => {
    const tx = makeTx(sent({ status: 'PAID' }));
    await expect(voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE })).rejects.toThrow(/paid/i);
  });

  it('refuses an invoice with receipts applied', async () => {
    const tx = makeTx(sent({ paymentAllocations: [{ id: 'alloc-1' }] }));
    await expect(voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE })).rejects.toThrow(/receipt|payment|applied|unallocate/i);
    expect(reverseJournalEntry).not.toHaveBeenCalled();
  });

  it('refuses a non-zero invoice without its own sales posting before claiming VOID', async () => {
    const tx = makeTx(sent({ number: 'OPEN-INV' }), []);
    await expect(voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE })).rejects.toThrow(/no sales posting to reverse/i);
    expect(tx.salesInvoice.updateMany).not.toHaveBeenCalled();
    expect(restoreConsumedLayers).not.toHaveBeenCalled();
    expect(reverseJournalEntry).not.toHaveBeenCalled();
  });

  it('still voids a zero-value invoice that posted nothing', async () => {
    const tx = makeTx(sent({ totalAmount: 0 }), []);
    await voidInvoice(tx as never, 'org-a', 'inv-1', { date: DATE });
    expect(tx.salesInvoice.updateMany).toHaveBeenCalledTimes(1);
    expect(reverseJournalEntry).not.toHaveBeenCalled();
  });
});
