import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../prisma', () => ({
  prisma: {
    ecommerceConnection: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    salesInvoice: { findMany: vi.fn() },
    item: { findMany: vi.fn() },
  },
}));

import { prisma } from '../prisma';
import { previewMarketplaceOrders, type PreviewOrder } from '../marketplace-import-preview';
import { importMarketplaceOrders } from '../marketplace-import';

const order = (orderNo: string, itemId = 'active', missingDate = false): PreviewOrder => ({
  orderNo,
  issueDate: '2026-06-02',
  sourceTotal: 100_000,
  missingDate,
  lines: [{ itemId, description: 'Product', sku: 'SKU-1', quantity: 1, unitPrice: 100_000 }],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.ecommerceConnection.findFirst).mockResolvedValue({
    platform: 'SHOPEE', customerId: 'customer-1', holdingAccountId: 'wallet-1', mappings: null,
  } as never);
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({
    taxEnabled: true, taxDefaultRate: 11, taxInclusiveByDefault: false,
  } as never);
  vi.mocked(prisma.salesInvoice.findMany).mockResolvedValue([{ poNumber: 'existing' }] as never);
  vi.mocked(prisma.item.findMany).mockResolvedValue([
    { id: 'active', name: 'Product', isActive: true },
    { id: 'inactive', name: 'Old Product', isActive: false },
  ] as never);
});

describe('marketplace import review', () => {
  it('rejects unsupported existing shops in both preview and posting', async () => {
    vi.mocked(prisma.ecommerceConnection.findFirst).mockResolvedValue({
      platform: 'TOKOPEDIA', customerId: 'customer-1', holdingAccountId: 'wallet-1', mappings: null,
    } as never);
    await expect(previewMarketplaceOrders('org-1', 'connection-1', [order('new')], { recordPayment: true })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('not supported') });
    await expect(importMarketplaceOrders('org-1', 'user-1', 'connection-1', [order('new')], { recordPayment: true })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('not supported') });
    expect(prisma.salesInvoice.findMany).not.toHaveBeenCalled();
  });
  it('blocks reversals, including previously imported orders, and unshipped statuses', async () => {
    const result = await previewMarketplaceOrders('org-1', 'connection-1', [
      { ...order('existing'), orderStatus: 'Cancelled' },
      { ...order('new'), orderStatus: 'Returned' },
      { ...order('unshipped'), orderStatus: 'To ship' },
    ], { recordPayment: true });
    expect(result.blocked).toBe(3);
    expect(result.create).toBe(0);
    expect(result.orders[0].reason).toContain('linked sales return');
    expect(result.orders[2].reason).toContain('confirmed shipment');
  });
  it('blocks secondary return evidence even with a valid shipment and retains the source total', async () => {
    const result = await previewMarketplaceOrders('org-1', 'connection-1', [
      { ...order('existing'), orderStatus: 'Selesai', requiresReturnReview: true, trackingNumber: 'TRACK' },
      { ...order('possible-return'), orderStatus: 'Telah Dikirim', shipmentDate: '2026-06-01', requiresReturnReview: true },
      { ...order('new'), orderStatus: 'Telah Dikirim', shipmentDate: '2026-06-01', requiresReturnReview: false },
      { ...order('needs-date', 'active', true), orderStatus: 'Telah Dikirim' },
    ], { recordPayment: false });
    expect(result.orders.map(row => row.status)).toEqual(['blocked', 'blocked', 'create', 'blocked']);
    expect(result.orders[0].reason).toContain('Verify its status');
    expect(result.orders[1]).toMatchObject({ sourceTotal: 100_000, invoiceTotal: null });
    expect(result.orders[1].reason).toContain('original shipment');
    expect(result.orders[3].reason).toContain('No usable order date');
    expect(result.logisticsUpdates).toBe(0);
  });

  it('classifies orders and uses posted invoice totals without writing invoices', async () => {
    const result = await previewMarketplaceOrders('org-1', 'connection-1', [
      order('existing'),
      order('new'),
      order('inactive-order', 'inactive'),
      order('undated', 'active', true),
      order('unknown', 'missing'),
      order('new'),
    ], { recordPayment: true });

    expect(result.create).toBe(1);
    expect(result.alreadyImported).toBe(1);
    expect(result.blocked).toBe(4);
    expect(result.amountDifferences).toBe(1);
    expect(result.orders[1]).toMatchObject({
      status: 'create', sourceTotal: 100_000, invoiceTotal: 111_000, difference: 11_000,
    });
    expect(result.orders[2].reason).toMatch(/inactive/i);
    expect(result.orders[3].reason).toMatch(/date/i);
    expect(result.orders[4].reason).toMatch(/unknown/i);
    expect(result.orders[5].reason).toMatch(/more than once/i);
    expect(result.sourceTotal).toBe(100_000);
    expect(result.invoiceTotal).toBe(111_000);
    expect(result.taxAmount).toBe(11_000);
  });

  it('offers a logistics-only update for an existing invoice with no tracking number', async () => {
    const existing = { ...order('existing'), trackingNumber: 'JX123', shippingCarrier: 'J&T Express' };
    const result = await previewMarketplaceOrders('org-1', 'connection-1', [existing], { recordPayment: true });

    expect(result.create).toBe(0);
    expect(result.logisticsUpdates).toBe(1);
    expect(result.orders[0]).toMatchObject({ status: 'logistics_update' });
  });

  it('flags missing customer and payment account before import', async () => {
    vi.mocked(prisma.ecommerceConnection.findFirst).mockResolvedValue({
      platform: 'SHOPEE', customerId: null, holdingAccountId: null, mappings: null,
    } as never);

    const paid = await previewMarketplaceOrders('org-1', 'connection-1', [order('new')], { recordPayment: true });
    expect(paid.paymentAccountMissing).toBe(true);
    expect(paid.setupErrors).toHaveLength(2);

    const unpaid = await previewMarketplaceOrders('org-1', 'connection-1', [order('new')], { recordPayment: false });
    expect(unpaid.paymentAccountMissing).toBe(false);
    expect(unpaid.setupErrors).toHaveLength(1);
  });
});
