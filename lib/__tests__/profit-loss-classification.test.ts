import { describe, expect, it } from 'vitest';
import { STANDARD_CHILD_ACCOUNTS } from '../organization/bootstrap';
import { classifyProfitLossAccounts } from '../profit-loss-classification';

const account = (id: string, code: string, name: string, type: 'REVENUE' | 'EXPENSE', extra: { reportGroup?: string | null; isActive?: boolean } = {}) =>
  ({ id, code, name, type, isActive: true, isPostable: true, reportGroup: null, ...extra });

describe('profit and loss classification (#241)', () => {
  it('splits the standard chart into COGS, other income and other expenses with no configuration', () => {
    // As bootstrapOrganization writes it: reportGroup repeats the type.
    const chart = STANDARD_CHILD_ACCOUNTS
      .filter((a) => a.type === 'REVENUE' || a.type === 'EXPENSE')
      .map((a) => account(a.code, a.code, a.name, a.type as 'REVENUE' | 'EXPENSE', { reportGroup: a.type }));
    const lines = classifyProfitLossAccounts(chart, {});
    expect(Object.fromEntries([...lines].sort())).toEqual({
      '4-9100': 'OTHER_INCOME',  // Late Fee Income
      '4-9200': 'OTHER_INCOME',  // Purchase Discount Income
      '4-9300': 'OTHER_INCOME',  // Gain on Asset Disposal
      '5-1000': 'COGS',          // Cost of Goods Sold
      '5-1900': 'COGS',          // Inventory Variance (also the purchase return variance default)
      '5-9100': 'OTHER_EXPENSE', // Loss on Asset Disposal
    });
    // Sales, returns, discounts and ordinary expenses stay where they are.
    for (const code of ['4-1000', '4-1100', '4-1200', '5-1100', '5-4000', '5-9000']) expect(lines.has(code)).toBe(false);
  });

  it('lets an explicit report group win, including an explicit operating group', () => {
    const accounts = [
      account('freight', '5300', 'Freight In', 'EXPENSE', { reportGroup: 'Harga Pokok Penjualan' }),
      account('interest', '4800', 'Bunga Bank', 'REVENUE', { reportGroup: 'Pendapatan Lain-lain' }),
      account('fx', '5800', 'Selisih Kurs', 'EXPENSE', { reportGroup: 'Beban Lain-lain' }),
      // Configured as the COGS role, but the owner grouped it as operating.
      account('cogs', '5100', 'Cost of Goods Sold', 'EXPENSE', { reportGroup: 'Operating Expenses' }),
    ];
    const lines = classifyProfitLossAccounts(accounts, { cogsExpense: 'cogs' });
    expect(Object.fromEntries(lines)).toEqual({ freight: 'COGS', interest: 'OTHER_INCOME', fx: 'OTHER_EXPENSE' });
  });

  it('recognises an exact COGS account name when no group is set, and every item COGS account', () => {
    const accounts = [
      account('hpp', '5100', 'Harga Pokok Penjualan', 'EXPENSE'),
      account('hpp-2', '5110', 'HPP Barang Konsinyasi', 'EXPENSE'),
      account('rent', '6100', 'Sewa Gudang', 'EXPENSE'),
    ];
    const lines = classifyProfitLossAccounts(accounts, {}, ['hpp-2', null, 'missing']);
    expect(Object.fromEntries(lines)).toEqual({ hpp: 'COGS', 'hpp-2': 'COGS' });
  });

  it('never guesses: without a matching account, sales revenue is not other income', () => {
    // The roles' "first account of the type" fallback would pick these.
    const accounts = [
      account('sales', '4000', 'Penjualan', 'REVENUE'),
      account('salary', '6000', 'Gaji Karyawan', 'EXPENSE'),
    ];
    expect(classifyProfitLossAccounts(accounts, {}).size).toBe(0);
  });

  it('keeps a configured but inactive COGS account classified, so its history stays in COGS', () => {
    const accounts = [account('old-cogs', '5150', 'COGS (old)', 'EXPENSE', { isActive: false })];
    expect(classifyProfitLossAccounts(accounts, { cogsExpense: 'old-cogs' }).get('old-cogs')).toBe('COGS');
  });

  it('ignores a role configured to an account of the wrong type', () => {
    const accounts = [account('sales', '4000', 'Penjualan', 'REVENUE')];
    expect(classifyProfitLossAccounts(accounts, { cogsExpense: 'sales', assetDisposalLoss: 'sales' }).size).toBe(0);
  });
});
