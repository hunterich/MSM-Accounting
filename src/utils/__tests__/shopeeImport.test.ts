import { describe, it, expect } from 'vitest';
import {
    buildProductKey,
    transformOrdersToInvoices,
    normalizeHeader,
    resolveHeaders,
} from '../shopeeImport';
import type {
    ParsedShopeeOrder,
    TransformConfig,
    TransformResult,
} from '../shopeeImport';

// ── buildProductKey ──────────────────────────────────────────

describe('buildProductKey', () => {
    it('uses SKU when available', () => {
        const key: string = buildProductKey({
            parentSKU: 'SKU-001',
            skuReference: '',
            productName: 'Face Cream',
            variationName: '50ml',
        });
        expect(key).toBe('[SKU-001] Face Cream - 50ml');
    });

    it('falls back to skuReference when parentSKU is empty', () => {
        const key: string = buildProductKey({
            parentSKU: '',
            skuReference: 'REF-002',
            productName: 'Toner',
            variationName: '',
        });
        expect(key).toBe('[REF-002] Toner');
    });

    it('uses product name only when no SKU', () => {
        const key: string = buildProductKey({
            parentSKU: '',
            skuReference: '',
            productName: 'Serum',
            variationName: 'Rose',
        });
        expect(key).toBe('Serum - Rose');
    });

    it('handles missing fields gracefully', () => {
        // The function accepts Pick<ShopeeLineItem, ...> — pass an empty-ish object
        const key: string = buildProductKey({
            parentSKU: '',
            skuReference: '',
            productName: '',
            variationName: '',
        });
        expect(key).toBe('');
    });
});

// ── transformOrdersToInvoices ────────────────────────────────

describe('transformOrdersToInvoices', () => {
    const sampleOrders: ParsedShopeeOrder[] = [
        {
            orderNumber: 'SHP-2026-001',
            orderDate: '2026-03-01',
            paymentDate: '2026-03-01',
            completionDate: '2026-03-05',
            buyerUsername: 'buyer1',
            recipientName: 'Test User',
            phone: '08123456789',
            shippingAddress: 'Jl. Sudirman No. 1',
            city: 'Jakarta',
            province: 'DKI Jakarta',
            paymentMethod: 'Bank Transfer',
            trackingNumber: 'JNE-123',
            totalPayment: 300000,
            totalProductAmount: 250000,
            sourceTotal: '250000.00',
            items: [
                {
                    productName: 'Face Cream',
                    variationName: '50ml',
                    priceAfterDiscount: 125000,
                    quantity: 2,
                    productTotal: 250000,
                    sourceLineAmount: '250000.00',
                    parentSKU: 'SKU-001',
                    skuReference: '',
                    sellerDiscount: 0,
                    shopeeDiscount: 0,
                },
            ],
        },
    ];

    const baseConfig: TransformConfig = {
        customerId: 'CUST-001',
        customerName: 'Shopee Customer',
        shopId: 'SHOP-001',
        invoiceStatus: 'Paid',
        dateField: 'completionDate',
        holdingAccount: 'BANK-001',
        itemMappings: {},
        inventoryProducts: [],
    };

    it('creates new invoices for fresh orders', () => {
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, baseConfig, []);
        expect(result.newInvoices).toHaveLength(1);
        expect(result.updatedInvoices).toHaveLength(0);
        expect(result.stats.newCount).toBe(1);
        expect(result.stats.totalAmount).toBe(250000);
    });

    it('sets invoice amount from totalProductAmount (not totalPayment)', () => {
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, baseConfig, []);
        expect(result.newInvoices[0].amount).toBe(250000);
    });

    it('generates INV/YYYY/MM/XXXXXX formatted number', () => {
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, baseConfig, []);
        expect(result.newInvoices[0].number).toMatch(/^INV\/\d{4}\/\d{2}\/\d{6}$/);
    });

    it('creates payment records when status is Paid', () => {
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, baseConfig, []);
        expect(result.payments).toHaveLength(1);
        expect(result.payments[0].amount).toBe(250000);
        expect(result.payments[0].method).toBe('Bank Transfer');
    });

    it('skips payments when status is Unpaid', () => {
        const result: TransformResult = transformOrdersToInvoices(
            sampleOrders,
            { ...baseConfig, invoiceStatus: 'Unpaid' },
            [],
        );
        expect(result.payments).toHaveLength(0);
    });

    it('updates existing invoice on re-import (upsert by poNumber)', () => {
        const existingInvoices = [
            { id: 'INV-EXIST-1', number: 'INV/2026/03/000001', poNumber: 'SHP-2026-001' },
        ];
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, baseConfig, existingInvoices);
        expect(result.newInvoices).toHaveLength(0);
        expect(result.updatedInvoices).toHaveLength(1);
        expect(result.updatedInvoices[0].id).toBe('INV-EXIST-1');
        expect(result.stats.updateCount).toBe(1);
    });

    it('applies item mappings when configured', () => {
        const config: TransformConfig = {
            ...baseConfig,
            itemMappings: { '[SKU-001] Face Cream - 50ml': 'PROD-101' },
            inventoryProducts: [{ id: 'PROD-101', name: 'Krim Wajah 50ml' }],
        };
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, config, []);
        const firstLine = result.newInvoices[0].items[0];
        expect(firstLine.inventoryItemId).toBe('PROD-101');
        expect(firstLine.description).toBe('Krim Wajah 50ml');
    });

    it('stores PO number as Shopee order number', () => {
        const result: TransformResult = transformOrdersToInvoices(sampleOrders, baseConfig, []);
        expect(result.newInvoices[0].poNumber).toBe('SHP-2026-001');
    });
});

// ── normalizeHeader ──────────────────────────────────────────

describe('normalizeHeader', () => {
    it('lowercases and strips punctuation', () => {
        expect(normalizeHeader('No. Pesanan')).toBe('nopesanan');
    });

    it('collapses whitespace and dashes', () => {
        expect(normalizeHeader('No   Pesanan')).toBe('nopesanan');
        expect(normalizeHeader('NO-PESANAN')).toBe('nopesanan');
    });

    it('strips parentheses', () => {
        expect(normalizeHeader('Username (Pembeli)')).toBe('usernamepembeli');
    });

    it('treats slash-separated words as one token', () => {
        expect(normalizeHeader('Kota/Kabupaten')).toBe('kotakabupaten');
    });

    it('returns empty for nullish', () => {
        expect(normalizeHeader('')).toBe('');
        // @ts-expect-error intentional null test
        expect(normalizeHeader(null)).toBe('');
    });
});

// ── resolveHeaders ───────────────────────────────────────────

describe('resolveHeaders', () => {
    it('resolves canonical Shopee headers exactly', () => {
        const result = resolveHeaders([
            'No. Pesanan', 'Nama Produk', 'Total Harga Produk', 'Status Pesanan',
        ]);
        expect(result.missingRequired).toHaveLength(0);
        expect(result.resolvedHeaders.orderNumber).toBe('No. Pesanan');
        expect(result.resolvedHeaders.productName).toBe('Nama Produk');
        expect(result.resolvedHeaders.productTotal).toBe('Total Harga Produk');
        expect(result.resolvedHeaders.orderStatus).toBe('Status Pesanan');
    });

    it('matches headers with different punctuation and casing', () => {
        const result = resolveHeaders([
            'no pesanan', 'NAMA PRODUK', 'total-harga-produk',
        ]);
        expect(result.missingRequired).toHaveLength(0);
        expect(result.resolvedHeaders.orderNumber).toBe('no pesanan');
    });

    it('uses aliases when Shopee renames a column', () => {
        const result = resolveHeaders([
            'Nomor Pesanan', 'Product Name', 'Product Total',
        ]);
        expect(result.missingRequired).toHaveLength(0);
        expect(result.resolvedHeaders.orderNumber).toBe('Nomor Pesanan');
        expect(result.resolvedHeaders.productName).toBe('Product Name');
    });

    it('reports missing required columns', () => {
        const result = resolveHeaders(['Nama Produk', 'Status Pesanan']);
        const missingKeys = result.missingRequired.map((m) => m.internalKey);
        expect(missingKeys).toContain('orderNumber');
        expect(missingKeys).toContain('productTotal');
        expect(missingKeys).not.toContain('productName');
    });

    it('reports optional missing columns without blocking', () => {
        const result = resolveHeaders([
            'No. Pesanan', 'Nama Produk', 'Total Harga Produk',
        ]);
        expect(result.missingRequired).toHaveLength(0);
        const optionalKeys = result.missingOptional.map((m) => m.internalKey);
        expect(optionalKeys).toContain('orderStatus');
        expect(optionalKeys).toContain('quantity');
    });

    it('reports unknown headers found in file', () => {
        const result = resolveHeaders([
            'No. Pesanan', 'Nama Produk', 'Total Harga Produk', 'Some Future Column',
        ]);
        expect(result.unknownHeaders).toContain('Some Future Column');
    });

    it('preserves the actual header string (not the alias) in resolvedHeaders', () => {
        const result = resolveHeaders(['no. pesanan!', 'Nama Produk', 'Total Harga Produk']);
        expect(result.resolvedHeaders.orderNumber).toBe('no. pesanan!');
    });
});

// ── TikTok Shop export support ───────────────────────────────

import * as XLSX from 'xlsx';
import { parseShopeeExcel } from '../shopeeImport';

/** Headers as they appear in a real TikTok Shop "Semua pesanan" export. */
const TIKTOK_HEADERS = [
    'Order ID', 'Order Status', 'Order Substatus', 'Seller SKU', 'Product Name',
    'Variation', 'Quantity', 'SKU Unit Original Price', 'SKU Subtotal After Discount',
    'SKU Seller Discount', 'SKU Platform Discount', 'Shipping Fee After Discount',
    'Order Amount', 'Created Time', 'Paid Time', 'Delivered Time', 'Tracking ID',
    'Buyer Username', 'Recipient', 'Phone #', 'Detail Address', 'Regency and City',
    'Province', 'Payment Method', 'Shipping Provider',
];

function buildTikTokFile(rows: unknown[][]): File {
    const ws = XLSX.utils.aoa_to_sheet([TIKTOK_HEADERS, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'OrderSKUList');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    return new File([buf], 'tiktok-orders.xlsx');
}

const tiktokRow = (overrides: Record<string, unknown> = {}): unknown[] => {
    const base: Record<string, unknown> = {
        'Order ID': '583622661095589262',
        'Order Status': 'Selesai',
        'Order Substatus': 'Selesai',
        'Seller SKU': 'CC246A',
        'Product Name': 'Cultusia True Color Shampo Gray',
        'Variation': 'shp grey',
        'Quantity': '1',
        'SKU Unit Original Price': '42000',
        'SKU Subtotal After Discount': '34200',
        'SKU Seller Discount': '7800',
        'SKU Platform Discount': '0',
        'Shipping Fee After Discount': '1000',
        'Order Amount': '35200',
        'Created Time': '21/04/2026 00:59:27',
        'Paid Time': '21/04/2026 00:59:59',
        'Delivered Time': '24/04/2026 10:00:00',
        'Tracking ID': 'JX1234567890',
        'Buyer Username': 'c***pliss',
        'Recipient': 'A***** S*******',
        'Phone #': '(+62)812****1234',
        'Detail Address': 'Jl. Mawar No. 1',
        'Regency and City': 'Kota Surabaya',
        'Province': 'Jawa Timur',
        'Payment Method': 'DANA',
        'Shipping Provider': 'J&T Express',
        ...overrides,
    };
    return TIKTOK_HEADERS.map((h) => base[h] ?? '');
};

/** TikTok puts a field-description row directly under the header. */
const descriptionRow = (): unknown[] =>
    tiktokRow({
        'Order ID': 'Platform unique order ID.',
        'Order Status': 'Current order status.',
        'Quantity': 'SKU sold quantity in the order.',
        'SKU Subtotal After Discount': 'It equals SKU Subtotal Before Discount minus discounts.',
        'Created Time': 'Order created time.',
    });

describe('TikTok Shop export parsing', () => {
    it('rejects unsupported shops before reading a file', async () => {
        const file = { arrayBuffer: () => { throw new Error('file should not be read'); } } as unknown as File;
        await expect(parseShopeeExcel(file, 'Shipped', 'Tokopedia')).rejects.toThrow('Order imports for Tokopedia are not supported');
        await expect(parseShopeeExcel(file, 'Shipped', 'Lazada')).rejects.toThrow('Order imports for Lazada are not supported');
    });

    it('rejects a TikTok export selected for a Shopee shop', async () => {
        const file = buildTikTokFile([tiktokRow()]);
        await expect(parseShopeeExcel(file, 'Shipped', 'Shopee')).rejects.toThrow('looks like a TikTok export');
    });

    it('uses seller-side sales before the platform-funded discount', async () => {
        const file = buildTikTokFile([tiktokRow({ 'Quantity': '2', 'SKU Subtotal After Discount': '30504', 'SKU Platform Discount': '2296', 'SKU Seller Discount': '200' })]);
        const result = await parseShopeeExcel(file, 'Selesai', 'TikTok');
        expect(result.parsedOrders[0].totalProductAmount).toBe(32800);
        expect(result.parsedOrders[0].items[0].priceAfterDiscount).toBe(16400);
    });
    it('resolves TikTok English headers onto the same internal keys', () => {
        const result = resolveHeaders(TIKTOK_HEADERS);
        expect(result.missingRequired).toHaveLength(0);
        expect(result.resolvedHeaders.orderNumber).toBe('Order ID');
        expect(result.resolvedHeaders.productTotal).toBe('SKU Subtotal After Discount');
        expect(result.resolvedHeaders.parentSKU).toBe('Seller SKU');
        expect(result.resolvedHeaders.trackingNumber).toBe('Tracking ID');
        expect(result.resolvedHeaders.shippingCarrier).toBe('Shipping Provider');
        expect(result.resolvedHeaders.totalPayment).toBe('Order Amount');
        expect(result.resolvedHeaders.phone).toBe('Phone #');
        expect(result.resolvedHeaders.orderCompletedTime).toBe('Delivered Time');
    });

    it('skips the description row and parses real orders', async () => {
        const file = buildTikTokFile([descriptionRow(), tiktokRow()]);
        const result = await parseShopeeExcel(file, 'Selesai');
        expect(result.parsedOrders).toHaveLength(1);
        const order = result.parsedOrders[0];
        expect(order.orderNumber).toBe('583622661095589262');
        expect(order.totalProductAmount).toBe(34200);
        expect(order.orderDate).toBe('2026-04-21');
        expect(order.completionDate).toBe('2026-04-24');
        expect(order.trackingNumber).toBe('JX1234567890');
        expect(order.shippingCarrier).toBe('J&T Express');
    });

    it('filters out Dibatalkan orders with the default Selesai filter', async () => {
        const file = buildTikTokFile([
            descriptionRow(),
            tiktokRow(),
            tiktokRow({ 'Order ID': '583620534579726242', 'Order Status': 'Dibatalkan' }),
        ]);
        const result = await parseShopeeExcel(file, 'Selesai');
        expect(result.parsedOrders).toHaveLength(1);
        expect(result.stats.skippedRows).toBe(1);
    });

    it('derives unit price from SKU subtotal when no after-discount price column exists', async () => {
        const file = buildTikTokFile([
            descriptionRow(),
            tiktokRow({ 'Quantity': '3', 'SKU Subtotal After Discount': '102600' }),
        ]);
        const result = await parseShopeeExcel(file, 'Selesai');
        const item = result.parsedOrders[0].items[0];
        expect(item.quantity).toBe(3);
        expect(item.productTotal).toBe(102600);
        expect(item.priceAfterDiscount).toBe(34200);
    });

    it('adds the TikTok-funded discount before rounding each of two seller lines to Rp3.33', async () => {
        const file = buildTikTokFile([
            descriptionRow(),
            tiktokRow({ 'Seller SKU': 'FIRST', 'SKU Subtotal After Discount': '3.30', 'SKU Platform Discount': '0.034' }),
            tiktokRow({ 'Seller SKU': 'SECOND', 'SKU Subtotal After Discount': '3.30', 'SKU Platform Discount': '0.034' }),
        ]);
        const result = await parseShopeeExcel(file, 'Selesai', 'TikTok');
        expect(result.parsedOrders[0].items.map(line => line.sourceLineAmount)).toEqual(['3.33', '3.33']);
        expect(result.parsedOrders[0].sourceTotal).toBe('6.66');
        expect(result.stats.totalAmount).toBe(6.66);
    });

    it('groups multiple SKU rows of one order into a single order', async () => {
        const file = buildTikTokFile([
            descriptionRow(),
            tiktokRow(),
            tiktokRow({ 'Seller SKU': 'CC247B', 'Product Name': 'Cultusia Serum', 'SKU Subtotal After Discount': '50000' }),
        ]);
        const result = await parseShopeeExcel(file, 'Selesai');
        expect(result.parsedOrders).toHaveLength(1);
        expect(result.parsedOrders[0].items).toHaveLength(2);
        expect(result.parsedOrders[0].totalProductAmount).toBe(84200);
    });

    it('stamps the configured platform into notes and audit', () => {
        const orders: ParsedShopeeOrder[] = [{
            orderNumber: '583622661095589262',
            orderDate: '2026-04-21', paymentDate: '2026-04-21', completionDate: '2026-04-24',
            buyerUsername: 'c***pliss', recipientName: 'A S', phone: '0812', shippingAddress: 'Jl. Mawar',
            city: 'Surabaya', province: 'Jawa Timur', paymentMethod: 'DANA', trackingNumber: 'JX1',
            totalPayment: 35200, totalProductAmount: 34200, sourceTotal: '34200.00',
            items: [{ productName: 'Shampo', variationName: '', priceAfterDiscount: 34200, quantity: 1, productTotal: 34200, sourceLineAmount: '34200.00', parentSKU: 'CC246A', skuReference: '', sellerDiscount: 0, shopeeDiscount: 0 }],
        }];
        const result = transformOrdersToInvoices(orders, {
            customerId: 'CUST-TT', customerName: 'TikTok Sales', shopId: 'SHOP-002', platform: 'TikTok',
        }, []);
        expect(result.newInvoices[0].notes).toMatch(/^TikTok \|/);
        expect(result.newInvoices[0].audit[0].action).toBe('Created (TikTok Import)');
        expect(result.payments[0].method).toBe('E-Wallet');
    });

    it('maps "Bayar di tempat" (TikTok COD) to COD', () => {
        const orders: ParsedShopeeOrder[] = [{
            orderNumber: '583375886106133963',
            orderDate: '2026-04-08', paymentDate: '2026-04-08', completionDate: '2026-04-08',
            buyerUsername: 'b', recipientName: 'r', phone: '', shippingAddress: '',
            city: '', province: '', paymentMethod: 'Bayar di tempat', trackingNumber: 'JX1',
            totalPayment: 35848, totalProductAmount: 34493, sourceTotal: '34493.00',
            items: [{ productName: 'Shampo', variationName: '', priceAfterDiscount: 34493, quantity: 1, productTotal: 34493, sourceLineAmount: '34493.00', parentSKU: 'CC247A', skuReference: '', sellerDiscount: 0, shopeeDiscount: 0 }],
        }];
        const result = transformOrdersToInvoices(orders, {
            customerId: 'C', customerName: 'TikTok Sales', shopId: 'S', platform: 'TikTok',
        }, []);
        expect(result.payments[0].method).toBe('COD');
    });
});

// ── Shopee reconciliation file (shopee.SHOP.FROM_TO.xlsx) ────

describe('Shopee reconciliation file parsing', () => {
    const HEADERS = [
        'No. Pesanan', 'Status Pesanan', 'Waktu Pesanan Dibuat', 'SKU Induk', 'Nama Produk',
        'Harga Setelah Diskon', 'Jumlah', 'Subtotal Pesanan', 'Waktu Pesanan Selesai',
        'Amount Received (Rp)',
    ];

    function buildReconFile(rows: unknown[][]): File {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Metric', 'Value'], ['Shop', 'CULTUSIA']]), 'Summary');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([HEADERS, ...rows]), 'Matched Orders');
        const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
        return new File([buf], 'shopee.cultusia.20260914_20260920.xlsx');
    }

    it('reads "Subtotal Pesanan" as the line total', () => {
        expect(resolveHeaders(HEADERS).resolvedHeaders.productTotal).toBe('Subtotal Pesanan');
    });

    it('keeps paid-out orders whatever their status text, even with the Selesai filter', async () => {
        const file = buildReconFile([
            ['2608125NSM5QC1', 'Sedang Dikirim', '2026-08-12 07:53', '233Q', 'Hair Color', 16000, 3, 48000, '', 36271],
            ['2608222QCECQUN', 'Pesanan diterima, namun Pembeli masih dapat mengajukan pengembalian hingga 2026-09-21.',
                '2026-08-22 17:30', '341B', 'Minyak Kemiri', 13634, 1, 13634, '2026-09-14 05:02', 9169],
            ['260912ABCDEFGH', 'Selesai', '2026-09-12 10:00', '341B', 'Minyak Kemiri', 13634, 1, 13634, '2026-09-15 08:00', 9169],
        ]);
        const result = await parseShopeeExcel(file, 'Selesai', 'Shopee');
        expect(result.headerReport.missingRequired).toHaveLength(0);
        expect(result.stats.skippedRows).toBe(0);
        expect(result.parsedOrders).toHaveLength(3);
        expect(result.parsedOrders[0].totalProductAmount).toBe(48000);
    });

    it('keeps a Shopee seller total of Rp6.67 when its displayed unit prices multiply to Rp6.66', async () => {
        const file = buildReconFile([
            ['2608125NSM5QC1', 'Selesai', '2026-08-12 07:53', '233Q', 'Hair Color', '2,22', 3, '6,67', '', 6.67],
        ]);
        const result = await parseShopeeExcel(file, 'Selesai', 'Shopee');
        expect(result.parsedOrders[0].items[0]).toMatchObject({ quantity: 3, priceAfterDiscount: 2.22, sourceLineAmount: '6.67' });
        expect(result.parsedOrders[0].sourceTotal).toBe('6.67');
    });

    it('calculates a missing Shopee subtotal but preserves an explicit zero', async () => {
        const file = buildReconFile([
            ['ORDER1', 'Selesai', '2026-08-12 07:53', 'SKU1', 'Hair Color', 2.22, 3, '', '', 6.66],
            ['ORDER1', 'Selesai', '2026-08-12 07:53', 'GIFT', 'Gift', 2.22, 1, 0, '', 6.66],
        ]);
        const result = await parseShopeeExcel(file, 'Selesai', 'Shopee');
        expect(result.parsedOrders[0].items.map(line => line.sourceLineAmount)).toEqual(['6.66', '0.00']);
        expect(result.parsedOrders[0].sourceTotal).toBe('6.66');
    });
});

// ── inventorySkuFor ──────────────────────────────────────────

import { inventorySkuFor } from '../shopeeImport';

describe('inventorySkuFor', () => {
    const noSku = { parentSKU: '', skuReference: '', productName: 'Cultusia Shampoo Warna Romantic Blue 150ml', variationName: 'Free Handuk' };

    it('uses the Shopee SKU when there is one', () => {
        expect(inventorySkuFor({ ...noSku, parentSKU: '233Q' })).toBe('233Q');
        expect(inventorySkuFor({ ...noSku, skuReference: 'REF-9' })).toBe('REF-9');
    });

    it('derives a stable SHP- code when Shopee has no SKU', () => {
        const sku = inventorySkuFor(noSku);
        expect(sku).toMatch(/^SHP-[0-9A-Z]{7}$/);
        expect(inventorySkuFor({ ...noSku })).toBe(sku);
        // Case/spacing differences in the export don't change it.
        expect(inventorySkuFor({ ...noSku, productName: noSku.productName.toUpperCase() })).toBe(sku);
    });

    it('gives different variations different codes', () => {
        expect(inventorySkuFor({ ...noSku, variationName: 'Romantic Blue' })).not.toBe(inventorySkuFor(noSku));
    });
});
