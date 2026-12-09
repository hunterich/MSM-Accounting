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
        (hasFinalCommission && name === 'biayakomisisebelumdiskon') ||
        (hasSellerNetRefund && name === 'totalpengembaliandanasetelahdiskon')) return undefined;
    if (hasNetShipping && name === 'ongkir') return 'shippingVariance';
    // Ongkir already includes the logistics service fee; it is split out below
    // so it can post to its own account.
    if (hasNetShipping && name === 'biayalayananlogistik') return 'logisticsServiceFee';
    return Object.hasOwn(TIKTOK_COLUMN_TO_KEY, name) ? TIKTOK_COLUMN_TO_KEY[name] : undefined;
  });
  const linkedOrderCol = header.indexOf('idpesananterkait');
  // The day TikTok released the funds. A weekly statement spans several
  // release days, so each order carries its own journal date.
  const settledCol = header.indexOf('waktupembayaranpesanan');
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
    if (hasNetShipping && charges.logisticsServiceFee) {
      charges.shippingVariance = (charges.shippingVariance ?? new MoneyDecimal(0)).minus(charges.logisticsServiceFee);
    }
    if (sellerSubtotalCol >= 0 && totalFeesCol >= 0) {
      const statementFees = readMarketplaceDecimal(row[totalFeesCol], `total fees for ${orderId}`);
      const mappedFees = Object.entries(charges).reduce((sum, [key, amount]) =>
        key === 'refund' ? sum : sum.minus(amount), new MoneyDecimal(0));
      if (!statementFees || !roundMoneyDecimal(mappedFees).eq(roundMoneyDecimal(statementFees))) {
        throw new Error(`Mapped fees for ${orderId} do not match Total Biaya. Review the TikTok fee columns before importing.`);
      }
    }
    const settlementDate = settledCol >= 0 ? readTikTokDate(row[settledCol], orderId) : undefined;
    orders.push({
      orderId,
      netReleased: roundMoneyDecimal(net).toFixed(2),
      charges: settlementPostingCharges(charges),
      ...(settlementDate ? { settlementDate } : {}),
      requireMappedCharges: true,
    });
  }
  return { orders, totalNetReleased: totalSettlementPayout(orders), nonOrderRows };
}

/** TikTok writes the release day as "2026/10/27" (sometimes with a time); Excel
 *  may also hold it as a date serial. Returns YYYY-MM-DD, or undefined if blank. */
export function readTikTokDate(raw: unknown, orderId: string): string | undefined {
  if (raw == null || String(raw).trim() === '') return undefined;
  let y: number, m: number, d: number;
  if (typeof raw === 'number') {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (!parsed) throw new Error(`Invalid payout date for ${orderId}.`);
    ({ y, m, d } = parsed);
  } else {
    const text = String(raw).trim();
    const ymd = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T].*)?$/.exec(text);
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T].*)?$/.exec(text);
    if (ymd) [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
    else if (dmy) [y, m, d] = [Number(dmy[3]), Number(dmy[2]), Number(dmy[1])];
    else throw new Error(`Invalid payout date for ${orderId}.`);
  }
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const check = new Date(`${iso}T00:00:00.000Z`);
  if (!Number.isFinite(check.valueOf()) || check.toISOString().slice(0, 10) !== iso) throw new Error(`Invalid payout date for ${orderId}.`);
  return iso;
}
