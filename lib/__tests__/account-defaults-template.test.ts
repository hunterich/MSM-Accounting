import { describe, it, expect } from 'vitest';
import { STANDARD_ROOT_ACCOUNTS, STANDARD_CHILD_ACCOUNTS } from '../organization/bootstrap';
import {
  ACCOUNT_DEFAULT_SPECS,
  resolveAccountDefaultId,
  resolveBankLinkedAssetAccountId,
  selectPaymentCashAccounts,
  isAccountUsableForRole,
  type AccountDefaultKey,
} from '../account-defaults';

/**
 * The account-default resolver ends in a last resort: "no preferred id, code or
 * keyword matched — take the first account of an allowed type". That fallback is
 * silent, and a wrong-but-balanced journal entry is far harder to notice later
 * than an error now. It is what posted purchase returns and input tax to Cash
 * and Bank before the standard chart carried accounts for those roles.
 *
 * So the template and the resolver have to stay in step. This pins the pairing
 * explicitly: if someone renames a template account, adds a role, or edits the
 * resolver's keywords, the break shows up here rather than in a customer's
 * ledger.
 */

const TYPE_LABEL: Record<string, string> = {
  ASSET: 'Asset',
  LIABILITY: 'Liability',
  EQUITY: 'Equity',
  REVENUE: 'Revenue',
  EXPENSE: 'Expense',
};

/** The chart exactly as `bootstrapOrganization` writes it: roots are headers
 *  (not postable), children are postable. Ids stand in as the account codes. */
const standardChart = [
  ...STANDARD_ROOT_ACCOUNTS.map((a) => ({
    id: a.code, code: a.code, name: a.name, type: TYPE_LABEL[a.type], isActive: true, isPostable: false,
  })),
  ...STANDARD_CHILD_ACCOUNTS.map((a) => ({
    id: a.code, code: a.code, name: a.name, type: TYPE_LABEL[a.type], isActive: true, isPostable: true,
  })),
];

/** Role → the account code a brand-new company should post it to. */
const EXPECTED: Record<AccountDefaultKey, string> = {
  bankAsset:            '1-1000',
  arControl:            '1-1200',
  inventoryAsset:       '1-1300',
  apTax:                '1-1400',
  apReturn:             '1-1500',
  apReturnVariance:     '5-1900',
  apControl:            '2-1000',
  arTax:                '2-1100',
  grIrClearing:         '2-1200',
  pphPayable:           '2-1300',
  openingBalanceEquity: '3-9000',
  retainedEarnings:     '3-1000',
  salesRevenue:         '4-1000',
  salesDiscount:        '4-1200',
  arPenalty:            '4-9100',
  apDiscount:           '4-9200',
  cogsExpense:          '5-1000',
  inventoryAdjustment:  '5-1900',
  arReturn:             '4-1100',
  arDiscount:           '4-1200',
  apPenalty:            '5-4000',
  roundingAccount:      '5-9000',
  assetDisposalGain:    '4-9300',
  assetDisposalLoss:    '5-9100',
};

describe('standard chart of accounts covers every account-default role', () => {
  it('declares an expectation for every role the resolver knows about', () => {
    // Guards the other direction: a new role added to ACCOUNT_DEFAULT_SPECS must
    // be given a home in the template, not left to the silent fallback.
    expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(ACCOUNT_DEFAULT_SPECS).sort());
  });

  it.each(Object.keys(ACCOUNT_DEFAULT_SPECS) as AccountDefaultKey[])(
    'resolves %s to its intended account with no org configuration',
    (key) => {
      expect(resolveAccountDefaultId(standardChart, {}, key)).toBe(EXPECTED[key]);
    },
  );

  it('never lands on an account of the wrong type or a non-postable header', () => {
    for (const key of Object.keys(ACCOUNT_DEFAULT_SPECS) as AccountDefaultKey[]) {
      const resolved = standardChart.find((a) => a.id === resolveAccountDefaultId(standardChart, {}, key));
      expect(isAccountUsableForRole(resolved, key), `${key} resolved to an unusable account`).toBe(true);
    }
  });

  it('keeps every template account code unique', () => {
    const codes = [...STANDARD_ROOT_ACCOUNTS, ...STANDARD_CHILD_ACCOUNTS].map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('parents every child account to a root that exists', () => {
    const roots = new Set(STANDARD_ROOT_ACCOUNTS.map((a) => a.code));
    for (const child of STANDARD_CHILD_ACCOUNTS) {
      expect(roots.has(child.parentCode), `${child.code} has no parent`).toBe(true);
    }
  });

  it('gives every account the normal side its type implies', () => {
    for (const a of [...STANDARD_ROOT_ACCOUNTS, ...STANDARD_CHILD_ACCOUNTS]) {
      const expected = a.type === 'ASSET' || a.type === 'EXPENSE' ? 'DEBIT' : 'CREDIT';
      expect(a.normalSide, `${a.code} ${a.name}`).toBe(expected);
    }
  });
});

describe('sales returns and discounts resolve to contra revenue (#220)', () => {
  const account = (id: string, code: string, name: string, type: string) =>
    ({ id, code, name, type, isActive: true, isPostable: true });

  it('puts returns and discounts in the revenue section of a new company', () => {
    for (const key of ['arReturn', 'arDiscount', 'salesDiscount'] as AccountDefaultKey[]) {
      const resolved = standardChart.find((a) => a.id === resolveAccountDefaultId(standardChart, {}, key));
      expect(resolved?.type, key).toBe('Revenue');
    }
  });

  it('prefers a revenue-type sales returns account over an expense one', () => {
    const accounts = [
      account('exp', '6100', 'Retur Penjualan (lama)', 'Expense'),
      account('rev', '4110', 'Retur Penjualan', 'Revenue'),
      account('exp-disc', '6200', 'Diskon Penjualan (lama)', 'Expense'),
      account('rev-disc', '4120', 'Diskon Penjualan', 'Revenue'),
    ];
    expect(resolveAccountDefaultId(accounts, {}, 'arReturn')).toBe('rev');
    expect(resolveAccountDefaultId(accounts, {}, 'arDiscount')).toBe('rev-disc');
  });

  it('keeps an existing company on its expense-type returns account', () => {
    const accounts = [
      account('sales', '4000', 'Penjualan', 'Revenue'),
      account('exp', '5-2000', 'Sales Returns', 'Expense'),
    ];
    expect(resolveAccountDefaultId(accounts, {}, 'arReturn')).toBe('exp');
    expect(resolveAccountDefaultId(accounts, { arReturn: 'exp' }, 'arReturn')).toBe('exp');
  });

  it('never guesses a purchase, admin-expense or sales-revenue account', () => {
    // The old keywords included "allowance", "beban administrasi" and a bare
    // "discount", and the role fell back to the first expense account.
    const accounts = [
      account('sales', '4-1000', 'Sales Revenue', 'Revenue'),
      account('purch-disc', '4-9200', 'Purchase Discount Income', 'Revenue'),
      account('purch-ret', '5-2100', 'Purchase Returns & Allowances', 'Expense'),
      account('admin', '5-6000', 'Beban Administrasi', 'Expense'),
      account('cogs', '5-1000', 'Cost of Goods Sold', 'Expense'),
    ];
    expect(resolveAccountDefaultId(accounts, {}, 'arReturn')).toBe('');
    expect(resolveAccountDefaultId(accounts, {}, 'arDiscount')).toBe('');
  });
});

describe('asset disposal defaults never fall back to an arbitrary account', () => {
  const account = (id: string, code: string, name: string, type: string) =>
    ({ id, code, name, type, isActive: true, isPostable: true });

  it('resolves nothing when no disposal account exists, even though other revenue/expense accounts do', () => {
    // The old disposal route matched "pendapatan lain" / "beban lain" and so
    // could post a gain or loss to any other-income or other-expense account.
    const accounts = [
      account('other-income', '4-9900', 'Pendapatan Lain-lain', 'Revenue'),
      account('other-expense', '5-9900', 'Beban Lain-lain', 'Expense'),
    ];
    expect(resolveAccountDefaultId(accounts, {}, 'assetDisposalGain')).toBe('');
    expect(resolveAccountDefaultId(accounts, {}, 'assetDisposalLoss')).toBe('');
  });

  it('honours an explicitly configured account and Indonesian account names', () => {
    const accounts = [
      account('other-income', '4-9900', 'Pendapatan Lain-lain', 'Revenue'),
      account('gain', '7100', 'Keuntungan Pelepasan Aset Tetap', 'Revenue'),
      account('loss', '8100', 'Kerugian Pelepasan Aset Tetap', 'Expense'),
    ];
    expect(resolveAccountDefaultId(accounts, {}, 'assetDisposalGain')).toBe('gain');
    expect(resolveAccountDefaultId(accounts, {}, 'assetDisposalLoss')).toBe('loss');
    expect(resolveAccountDefaultId(accounts, { assetDisposalGain: 'other-income' }, 'assetDisposalGain')).toBe('other-income');
  });
});

describe('bank default safety', () => {
  const account = (id: string, code: string, name: string, extra = {}) =>
    ({ id, code, name, type: 'ASSET', isActive: true, isPostable: true, parentId: null, ...extra });

  it.each(['112', '111', '113'])('resolves preferred code %s without requiring bank keywords', code => {
    expect(resolveAccountDefaultId([account('bca', code, 'BCA 0123-456')], {}, 'bankAsset')).toBe('bca');
  });

  it('does not resolve Kasbon or an arbitrary asset as an automatic bank default', () => {
    const accounts = [account('advances', '1800', 'Kasbon Karyawan'), account('ar', '1210', 'Piutang Usaha')];
    expect(resolveAccountDefaultId(accounts, {}, 'bankAsset')).toBe('');
    expect(resolveAccountDefaultId([...accounts, account('cash', '1190', 'Kas Kecil')], {}, 'bankAsset')).toBe('cash');
  });

  it('can resolve a child bank account through its cash header', () => {
    expect(resolveAccountDefaultId([
      account('header', '1000', 'Kas & Bank', { isPostable: false }),
      account('bca', '1190', 'BCA 0123-456', { parentId: 'header' }),
    ], {}, 'bankAsset')).toBe('bca');
  });
});

describe('Banking-mapped payment accounts', () => {
  const account = (id: string, name: string, extra = {}) =>
    ({ id, code: '1190', name, type: 'ASSET', parentId: null, isActive: true, isPostable: true, ...extra });

  it('includes multiple named bank/holding assets alongside the configured default', () => {
    const accounts = [account('cash', 'Cash'), account('bca', 'BCA 0123'), account('mandiri', 'Mandiri'), account('shopee', 'Saldo Shopee'), account('advances', 'Kasbon Karyawan')];
    const banks = [{ id: 'b1', name: 'BCA 0123' }, { id: 'b2', name: 'Mandiri' }, { id: 'b3', name: 'Saldo Shopee' }];
    expect(selectPaymentCashAccounts(accounts, banks, { bankAsset: 'cash' }).map(a => a.id)).toEqual(['cash', 'bca', 'mandiri', 'shopee']);
    expect(selectPaymentCashAccounts(accounts, [], { bankAsset: 'cash' }).map(a => a.id)).toEqual(['cash']);
  });

  it('does not permit Banking mappings to bypass asset/activity/postability checks', () => {
    const accounts = [
      account('cash', 'Cash'), account('inactive', 'BCA 0123', { isActive: false }),
      account('header', 'Mandiri', { isPostable: false }), account('loan', 'Shopee Wallet', { type: 'LIABILITY' }),
    ];
    const banks = [{ id: 'b1', name: 'BCA 0123' }, { id: 'b2', name: 'Mandiri' }, { id: 'b3', name: 'Shopee Wallet' }];
    expect(selectPaymentCashAccounts(accounts, banks, { bankAsset: 'cash' }).map(a => a.id)).toEqual(['cash']);
  });
});

describe('Banking identifiers cannot accidentally authorize receivables', () => {
  const account = (id: string, code: string, name: string) =>
    ({ id, code, name, type: 'ASSET', parentId: null, isActive: true, isPostable: true });
  const accounts = [
    account('ar', '1-1200', 'Piutang Usaha'), account('cash', '1190', 'Cash'),
    account('bca', '1-1010', 'BCA 0123'), account('mandiri', '1-1020', 'Mandiri'),
  ];

  it.each(['1', '01', '120'])('ignores short or embedded code %s in both the resolver and picker', code => {
    const banks = [{ id: 'bank', code, name: 'Settlement' }];
    expect(resolveBankLinkedAssetAccountId(banks, accounts, {}, 'bank')).toBe('cash');
    expect(selectPaymentCashAccounts(accounts, banks, {}).map(a => a.id)).toEqual(['cash']);
  });

  it('keeps exact long codes and bounded bank names usable', () => {
    expect(resolveBankLinkedAssetAccountId([{ id: 'b', code: '1-1010' }], accounts, {}, 'b')).toBe('bca');
    expect(resolveBankLinkedAssetAccountId([{ id: 'b', bankName: 'BCA' }], accounts, {}, 'b')).toBe('bca');
    expect(resolveBankLinkedAssetAccountId([{ id: 'b', name: 'Mandiri' }], accounts, {}, 'b')).toBe('mandiri');
    expect(resolveBankLinkedAssetAccountId([{ id: 'b', name: 'BCA' }], [
      account('ar', '1-1200', 'Piutang BCARD'), account('cash', '1190', 'Cash'),
    ], {}, 'b')).toBe('cash');
  });

  it('does not choose the first of multiple whole-word matches', () => {
    const ambiguous = [...accounts, account('bca2', '1-1030', 'BCA 0456')];
    expect(resolveBankLinkedAssetAccountId([{ id: 'b', bankName: 'BCA' }], ambiguous, {}, 'b')).toBe('cash');
    expect(resolveBankLinkedAssetAccountId([{ id: 'b', name: 'BCA 0456', bankName: 'BCA' }], ambiguous, {}, 'b')).toBe('bca2');
  });

  it('does not authorize assets through inactive Banking records', () => {
    const banks = [{ id: 'b', name: 'BCA 0123', isActive: false }];
    expect(resolveBankLinkedAssetAccountId(banks, accounts, {}, 'b')).toBe('cash');
    expect(selectPaymentCashAccounts(accounts, banks, {}).map(a => a.id)).toEqual(['cash']);
  });
});
