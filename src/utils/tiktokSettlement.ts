import * as XLSX from 'xlsx';
import type { Decimal } from '@prisma/client/runtime/index-browser.js';
import { MoneyDecimal, roundMoneyDecimal } from '@/lib/money-decimal';
import { normalizeHeader } from './headerUtils';
import { isTikTokSettlement } from './marketplaceFormat';
import { readMarketplaceDecimal } from './marketplaceMoney';
import { TIKTOK_COLUMN_TO_KEY, type SettlementFeeKey } from './settlementMapping';
import { settlementPostingCharges, totalSettlementPayout, type SettlementCharges } from './settlementMoney';
import type { SettlementParseResult } from './shopeeSettlement';

export async function parseTikTokSettlement(file: File): Promise<SettlementParseResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  if (!isTikTokSettlement(wb.SheetNames)) {
    throw new Error('This does not look like a TikTok settlement statement (expected a "Detail pesanan" sheet).');
  }
  const ws = wb.Sheets['Detail pesanan'];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
  const rawHeader = (rows[0] ?? []).map(c => String(c ?? ''));
  const header = rawHeader.map(normalizeHeader);
  const orderCol = header.indexOf('idpesananpenyesuaian');
  const typeCol = header.indexOf('jenistransaksi');
  const netCol = header.indexOf('jumlahpenyelesaianpembayaran');
  if (orderCol < 0 || typeCol < 0 || netCol < 0) throw new Error('TikTok Detail pesanan sheet is missing expected columns.');

  const sellerSubtotalCol = header.indexOf('subtotalsetelahdiskonpenjual');
  const totalFeesCol = header.indexOf('totalbiaya');
  const hasNetShipping = sellerSubtotalCol >= 0 && header.includes('ongkir');
  const hasFinalCommission = header.includes('biayakomisiplatform');
  const hasSellerNetRefund = header.includes('subtotalpengembaliandanasetelahdiskonpenjual');
  const chargeKeys = header.map((name): SettlementFeeKey | undefined => {
    // The invoice already reflects the seller discount. These other detail
    // columns repeat amounts reflected in the corresponding net column.
    if ((sellerSubtotalCol >= 0 && name === 'diskonpenjual') ||
        (hasNetShipping && name === 'biayalayananlogistik') ||
        (hasFinalCommission && name === 'biayakomisisebelumdiskon') ||
        (hasSellerNetRefund && name === 'totalpengembaliandanasetelahdiskon')) return undefined;
    if (hasNetShipping && name === 'ongkir') return 'shippingVariance';
    return Object.hasOwn(TIKTOK_COLUMN_TO_KEY, name) ? TIKTOK_COLUMN_TO_KEY[name] : undefined;
  });
  const linkedOrderCol = header.indexOf('idpesananterkait');
  const orders: SettlementParseResult['orders'] = [];
  const nonOrderRows: SettlementParseResult['nonOrderRows'] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] as unknown[];
    const orderId = String(row[orderCol] ?? '').trim();
    if (!orderId) continue;
    const type = String(row[typeCol] ?? '').trim();
    const net = readMarketplaceDecimal(row[netCol], `released amount for ${orderId}`);
    if (type !== 'Pesanan') {
      const linkedOrderId = String(row[linkedOrderCol] ?? '').trim();
      nonOrderRows.push({ orderId, type, amount: net?.toNumber() ?? 0, ...(linkedOrderId ? { linkedOrderId } : {}) });
      continue;
    }
    if (!net) throw new Error(`Invalid released amount for ${orderId}.`);
    const charges: SettlementCharges<Decimal> = {};
    chargeKeys.forEach((key, col) => {
      if (!key) return;
      const v = readMarketplaceDecimal(row[col], `${rawHeader[col]} amount for ${orderId}`);
      if (!v || v.isZero()) return;
      if (key === 'refund' && v.gt(0)) throw new Error(`Refund reversal for ${orderId} needs review.`);
      // TikTok reports fees as deductions and fee reversals as credits.
      charges[key] = (charges[key] ?? new MoneyDecimal(0)).minus(v);
    });
    if (sellerSubtotalCol >= 0 && totalFeesCol >= 0) {
      const statementFees = readMarketplaceDecimal(row[totalFeesCol], `total fees for ${orderId}`);
      const mappedFees = Object.entries(charges).reduce((sum, [key, amount]) =>
        key === 'refund' ? sum : sum.minus(amount), new MoneyDecimal(0));
      if (!statementFees || !roundMoneyDecimal(mappedFees).eq(roundMoneyDecimal(statementFees))) {
        throw new Error(`Mapped fees for ${orderId} do not match Total Biaya. Review the TikTok fee columns before importing.`);
      }
    }
    orders.push({
      orderId,
      netReleased: roundMoneyDecimal(net).toFixed(2),
      charges: settlementPostingCharges(charges),
      requireMappedCharges: true,
    });
  }
  return { orders, totalNetReleased: totalSettlementPayout(orders), nonOrderRows };
}
