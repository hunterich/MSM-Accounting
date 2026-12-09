import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseTikTokSettlement, readTikTokDate } from '../tiktokSettlement';

function fakeTikTok(detail: unknown[][]): File {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detail), 'Detail pesanan');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Laporan']]), 'Laporan');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return new File([buf], 'income_TIKTOK.xlsx');
}

describe('parseTikTokSettlement', () => {
  it('extracts Pesanan orders with mapped charges + net; reports non-order rows', async () => {
    const res = await parseTikTokSettlement(fakeTikTok([
      ['ID Pesanan/Penyesuaian', 'Jenis transaksi', 'Jumlah penyelesaian pembayaran', 'Biaya komisi platform', 'Komisi Afiliasi', 'Diskon penjual'],
      ['ORD1', 'Pesanan', 44885, -3069, -2046, -1000],
      ['ADJ1', 'Pembayaran GMV untuk Iklan TikTok', -11100000, 0, 0, 0],
    ]));
    expect(res.orders).toHaveLength(1);
    const o = res.orders[0];
    expect(o.orderId).toBe('ORD1');
    expect(o.netReleased).toBe('44885.00');
    expect(o.charges.commissionFee).toBe('3069.00');
    expect(o.charges.serviceFee).toBe('2046.00');
    expect(o.charges.sellerPromotion).toBe('1000.00');
    expect(res.nonOrderRows).toEqual([{ orderId: 'ADJ1', type: 'Pembayaran GMV untuk Iklan TikTok', amount: -11100000 }]);
  });
  it('rejects a non-TikTok workbook', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Order ID']]), 'Sheet1');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    await expect(parseTikTokSettlement(new File([buf], 'x.xlsx'))).rejects.toThrow();
  });
  it('captures the net refund once, without adding its before-discount components', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['ID Pesanan/Penyesuaian', 'Jenis transaksi', 'Jumlah penyelesaian pembayaran', 'Total pengembalian dana setelah diskon', 'Total pengembalian dana sebelum diskon', 'Pengembalian dana diskon penjual', 'Biaya layanan Program Growth Xtra'],
      ['ORD2', 'Pesanan', -90, -90, -100, 10, -5],
    ]), 'Detail pesanan');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Laporan']]), 'Laporan');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const result = await parseTikTokSettlement(new File([buf], 'income.xlsx'));
    expect(result.orders[0].charges.refund).toBe('90.00');
    expect(result.orders[0].charges.growthXtraFee).toBe('5.00');
  });
  it('adds components of the same fee before rounding and sums rounded order payouts', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['ID Pesanan/Penyesuaian', 'Jenis transaksi', 'Jumlah penyelesaian pembayaran', 'Biaya komisi platform', 'Komisi Afiliasi', 'Komisi Mitra Afiliasi'],
      ['ORD1', 'Pesanan', '3.334', '-0.005', '-0.002', '-0.003'],
      ['ORD2', 'Pesanan', '3.334', 0, 0, 0],
    ]), 'Detail pesanan');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Laporan']]), 'Laporan');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const result = await parseTikTokSettlement(new File([buf], 'income.xlsx'));
    expect(result.orders[0].charges).toEqual({ commissionFee: '0.01', serviceFee: '0.01' });
    expect(result.totalNetReleased).toBe('6.66');
  });
  const currentHeaders = [
    'ID Pesanan/Penyesuaian', 'Jenis transaksi', 'Jumlah penyelesaian pembayaran',
    'Subtotal setelah diskon penjual', 'Diskon penjual', 'Subtotal pengembalian dana setelah diskon penjual',
    'Total Biaya', 'Biaya komisi platform', 'Biaya komisi sebelum diskon', 'Komisi dinamis',
    'Biaya layanan Mall', 'Biaya layanan cashback bonus', 'Ongkir', 'Biaya layanan logistik',
    'Komisi Afiliasi', 'Komisi Iklan Toko afiliasi', 'Biaya pemrosesan pesanan', 'PPh Pasal 22 dipungut', 'ID pesanan terkait',
  ];
  it('reconciles the current seller report using signed net fees and leaves adjustments separate', async () => {
    const result = await parseTikTokSettlement(fakeTikTok([
      currentHeaders,
      ['ORD1', 'Pesanan', 55, 100, -12, -20, -25, 4, -10, -6, -2, -3, -8, -5, -4, -3, -2, -1],
      ['ADJ1', 'Penggantian dana oleh platform', 9, ...Array(15).fill(null), 'ORD1'],
    ]));
    expect(result.orders).toEqual([{
      orderId: 'ORD1', netReleased: '55.00', requireMappedCharges: true,
      charges: {
        refund: '20.00', commissionFee: '-4.00', dynamicCommissionFee: '6.00',
        mallServiceFee: '2.00', cashbackServiceFee: '3.00',
        // Ongkir (8) includes the logistics service fee (5).
        shippingVariance: '3.00', logisticsServiceFee: '5.00',
        serviceFee: '4.00', affiliateAdsFee: '3.00',
        orderProcessingFee: '2.00', customTax: '1.00',
      },
    }]);
    expect(result.totalNetReleased).toBe('55.00');
    expect(result.nonOrderRows).toEqual([{ orderId: 'ADJ1', linkedOrderId: 'ORD1', type: 'Penggantian dana oleh platform', amount: 9 }]);
  });
  it('requires the mapped fee components to agree with Total Biaya in the current report', async () => {
    const file = fakeTikTok([
      [...currentHeaders, 'New unknown fee'],
      ['ORD1', 'Pesanan', 90, 100, 0, 0, -10, -8, ...Array(11).fill(null), -2],
    ]);
    await expect(parseTikTokSettlement(file)).rejects.toThrow('Mapped fees for ORD1 do not match Total Biaya');
  });
  it('dates each order by its own release day so a weekly statement posts per day', async () => {
    const result = await parseTikTokSettlement(fakeTikTok([
      ['ID Pesanan/Penyesuaian', 'Jenis transaksi', 'Waktu pemesanan', 'Waktu pembayaran pesanan', 'Jumlah penyelesaian pembayaran'],
      ['ORD1', 'Pesanan', '2026/10/14', '2026/10/21', 100],
      ['ORD2', 'Pesanan', '2026/10/20', '2026/10/27', 200],
      ['ADJ1', 'Pembayaran GMV untuk Iklan TikTok', '2026/10/27', '2026/10/27', -50],
    ]));
    expect(result.orders.map(o => [o.orderId, o.settlementDate])).toEqual([['ORD1', '2026-10-21'], ['ORD2', '2026-10-27']]);
  });
  it('leaves the date unset when the column is blank and rejects an impossible date', async () => {
    const headers = ['ID Pesanan/Penyesuaian', 'Jenis transaksi', 'Waktu pembayaran pesanan', 'Jumlah penyelesaian pembayaran'];
    const blank = await parseTikTokSettlement(fakeTikTok([headers, ['ORD1', 'Pesanan', '', 100]]));
    expect(blank.orders[0].settlementDate).toBeUndefined();
    await expect(parseTikTokSettlement(fakeTikTok([headers, ['ORD1', 'Pesanan', '2026/02/30', 100]]))).rejects.toThrow('Invalid payout date for ORD1');
  });
  it('reads the release day in the formats TikTok and Excel produce', () => {
    expect(readTikTokDate('2026/10/27', 'X')).toBe('2026-10-27');
    expect(readTikTokDate('2026-10-27 13:05:00', 'X')).toBe('2026-10-27');
    expect(readTikTokDate('27/10/2026', 'X')).toBe('2026-10-27');
    expect(readTikTokDate(46322, 'X')).toBe('2026-10-27');
    expect(readTikTokDate(null, 'X')).toBeUndefined();
    expect(() => readTikTokDate('next week', 'X')).toThrow('Invalid payout date for X');
  });
});
