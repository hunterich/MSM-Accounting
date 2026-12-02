import type { AccountTypeValue } from './account-rules';
import { selectCashAccounts, selectReceiptDepositAccounts, type CashAccountLike } from './cash-accounts';

type AccountLike = {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
  isPostable: boolean;
  parentId?: string | null;
  reportGroup?: string | null;
  cashFlowClass?: string | null;
};

type BankAccountLike = {
  id: string;
  name?: string;
  code?: string;
  bankName?: string;
  isActive?: boolean;
};

type AccountDefaultSpec = {
  label: string;
  description: string;
  allowedTypes: AccountTypeValue[];
  preferredIds?: string[];
  preferredCodes?: string[];
  keywords?: string[];
  /**
   * Never take the resolver's last resort ("first account of an allowed type").
   * For roles where a wrong-but-balanced posting is worse than refusing: with
   * no configured, preferred-code or keyword match the role resolves to ''.
   */
  noFallback?: boolean;
};

export const ACCOUNT_DEFAULT_SPECS = {
  bankAsset: {
    label: 'Bank / Cash Asset',
    description: 'Default asset account used when cash moves through bank or cash transactions.',
    allowedTypes: ['Asset'],
    preferredIds: ['COA-1120', 'COA-1110', 'COA-1130'],
    preferredCodes: ['112', '111', '113'],
    keywords: ['bank', 'kas', 'cash', 'giro'],
  },
  arControl: {
    label: 'Accounts Receivable',
    description: 'Default A/R control account for customer invoices and settlements.',
    allowedTypes: ['Asset'],
    preferredIds: ['COA-1210'],
    preferredCodes: ['121'],
    keywords: ['piutang usaha', 'accounts receivable', 'piutang'],
  },
  // Sales returns and discounts reduce revenue (contra revenue: a REVENUE
  // account with a credit normal side, whose debit balance lowers total revenue
  // on the P&L). Expense accounts stay allowed so companies already set up that
  // way keep working, but a matching Revenue account is preferred (#220).
  arDiscount: {
    label: 'Sales Discount on Payments',
    description: 'Contra-revenue account (or an existing expense account) used when customer payment discounts are granted.',
    allowedTypes: ['Revenue', 'Expense'],
    preferredIds: ['COA-5300'],
    preferredCodes: ['4-1200', '53'],
    keywords: ['diskon penjualan', 'potongan penjualan', 'sales discount'],
    noFallback: true,
  },
  arPenalty: {
    label: 'Late Fee Revenue',
    description: 'Revenue account used for customer penalties or finance charges.',
    allowedTypes: ['Revenue'],
    preferredIds: ['COA-4200'],
    preferredCodes: ['42'],
    keywords: ['denda', 'pendapatan lain', 'finance charge', 'late fee'],
  },
  arReturn: {
    label: 'Sales Returns (Contra Revenue)',
    description: 'Contra-revenue account (or an existing expense account) used for sales returns and credit notes.',
    allowedTypes: ['Revenue', 'Expense'],
    preferredIds: ['COA-5300'],
    preferredCodes: ['4-1100', '53'],
    keywords: ['retur penjualan', 'sales return'],
    noFallback: true,
  },
  arTax: {
    label: 'Output Tax Payable',
    description: 'Liability account used for tax on sales returns and credit notes.',
    allowedTypes: ['Liability'],
    preferredIds: ['COA-2200'],
    preferredCodes: ['22'],
    keywords: ['hutang pajak', 'ppn keluaran', 'tax payable', 'pajak'],
  },
  apControl: {
    label: 'Accounts Payable',
    description: 'Default A/P control account for vendor bills and settlements.',
    allowedTypes: ['Liability'],
    preferredIds: ['COA-2100'],
    preferredCodes: ['21'],
    keywords: ['hutang usaha', 'accounts payable', 'hutang'],
  },
  grIrClearing: {
    label: 'Goods Received Not Invoiced (GR/IR)',
    description: 'Clearing liability for goods received but not yet invoiced.',
    allowedTypes: ['Liability'],
    preferredCodes: ['2150', '215'],
    keywords: ['penerimaan barang belum tertagih', 'goods received not invoiced', 'grir', 'gr ir', 'uninvoiced receipts', 'akrual pembelian'],
  },
  apDiscount: {
    label: 'Purchase Discount Income',
    description: 'Revenue account used when vendor payment discounts are received.',
    allowedTypes: ['Revenue'],
    preferredIds: ['COA-4200'],
    preferredCodes: ['42'],
    keywords: ['diskon pembelian', 'purchase discount', 'pendapatan lain'],
  },
  apPenalty: {
    label: 'Vendor Penalty Expense',
    description: 'Expense account used for late fees or penalties charged by vendors.',
    allowedTypes: ['Expense'],
    preferredIds: ['COA-5300'],
    preferredCodes: ['53'],
    keywords: ['denda', 'penalty', 'beban administrasi'],
  },
  // Purchase returns clear through an asset account: the return debits it at the
  // agreed value and the debit note credits it, so its balance is exactly the
  // credit still owed by suppliers (#220). No guessing: an unrelated asset or
  // expense account is worse than a clear refusal (it once resolved to Cash).
  apReturn: {
    label: 'Purchase Returns Clearing',
    description: 'Clearing account (usually an asset) debited by purchase returns at the agreed value and credited by their debit notes.',
    allowedTypes: ['Asset', 'Expense'],
    preferredIds: ['COA-5300'],
    preferredCodes: ['1-1500', '53'],
    keywords: ['retur pembelian', 'purchase return'],
    noFallback: true,
  },
  apReturnVariance: {
    label: 'Purchase Return Cost Difference',
    description: 'Expense account for the difference between the stock cost of returned goods and the value the supplier credits.',
    allowedTypes: ['Expense'],
    preferredCodes: ['5-1900'],
    keywords: ['purchase return variance', 'purchase price variance', 'selisih harga', 'inventory variance', 'selisih persediaan'],
    noFallback: true,
  },
  apTax: {
    label: 'Input Tax Receivable',
    description: 'Asset account used for tax on purchase returns and debit notes.',
    allowedTypes: ['Asset'],
    preferredIds: ['COA-1210'],
    preferredCodes: ['121'],
    keywords: ['ppn masukan', 'tax receivable', 'piutang pajak', 'piutang'],
  },
  pphPayable: {
    label: 'PPh Withholding Payable',
    description: 'Liability for income tax (PPh) withheld from vendor bills, owed to the tax office.',
    allowedTypes: ['Liability'],
    preferredCodes: ['2160', '216', '2120'],
    keywords: ['hutang pph', 'utang pph', 'pph payable', 'withholding tax payable', 'pph 23', 'pph 21', 'pph pasal'],
  },
  inventoryAsset: {
    label: 'Inventory Asset',
    description: 'Inventory control account used for stocked items.',
    allowedTypes: ['Asset'],
    preferredIds: ['COA-1310'],
    preferredCodes: ['131'],
    keywords: ['persediaan barang dagang', 'inventory', 'persediaan'],
  },
  salesRevenue: {
    label: 'Sales Revenue',
    description: 'Primary revenue account for inventory sales.',
    allowedTypes: ['Revenue'],
    preferredIds: ['COA-4100'],
    preferredCodes: ['41'],
    keywords: ['penjualan', 'sales', 'revenue', 'pendapatan'],
  },
  cogsExpense: {
    label: 'Cost of Goods Sold',
    description: 'Expense account used for cost of goods sold.',
    allowedTypes: ['Expense'],
    preferredIds: ['COA-5100'],
    preferredCodes: ['51'],
    keywords: ['hpp', 'harga pokok penjualan', 'cost of goods sold'],
  },
  retainedEarnings: {
    label: 'Retained Earnings',
    description: 'Equity account the fiscal-year close rolls revenue and expenses into.',
    allowedTypes: ['Equity'],
    preferredIds: ['COA-3100'],
    // 3-1000 only. Deliberately NOT falling back to 3-9000 the way
    // openingBalanceEquity falls back to 3-1000: if a chart has just one equity
    // account the two roles do land on it together, but the fallback should not
    // steer them there on a chart that separates them.
    preferredCodes: ['3-1000', '31'],
    keywords: ['retained earnings', 'laba ditahan', 'saldo laba'],
  },
  openingBalanceEquity: {
    label: 'Opening Balance Equity',
    description: 'Equity offset for opening inventory and other onboarding balances.',
    allowedTypes: ['Equity'],
    preferredIds: ['COA-3900', 'COA-3100'],
    preferredCodes: ['3-9000', '39', '3-1000', '31'],
    keywords: ['opening balance equity', 'saldo awal', 'modal awal', 'modal', 'retained earnings', 'laba ditahan', 'equity', 'ekuitas'],
  },
  inventoryAdjustment: {
    label: 'Inventory Adjustment / Variance',
    description: 'Variance offset for stock adjustments (over/short counts).',
    allowedTypes: ['Expense'],
    preferredIds: ['COA-5190', 'COA-5150'],
    preferredCodes: ['519', '515', '5190'],
    keywords: ['selisih persediaan', 'inventory variance', 'penyesuaian persediaan', 'stock adjustment'],
  },
  roundingAccount: {
    label: 'Rounding Difference',
    description: 'Sub-rupiah rounding deltas on tax-inclusive invoice math.',
    allowedTypes: ['Expense', 'Revenue'],
    preferredIds: ['COA-8200', 'COA-4900'],
    preferredCodes: ['82', '49', '7200'],
    keywords: ['pembulatan', 'rounding', 'selisih pembulatan'],
  },
  assetDisposalGain: {
    label: 'Gain on Asset Disposal',
    description: 'Revenue account credited when a fixed asset is disposed of for more than its book value. Asset disposal is refused until one is found or set.',
    allowedTypes: ['Revenue'],
    preferredCodes: ['4-9300'],
    keywords: ['gain on asset disposal', 'gain on disposal', 'keuntungan pelepasan', 'laba pelepasan'],
    noFallback: true,
  },
  assetDisposalLoss: {
    label: 'Loss on Asset Disposal',
    description: 'Expense account debited when a fixed asset is disposed of for less than its book value. Asset disposal is refused until one is found or set.',
    allowedTypes: ['Expense'],
    preferredCodes: ['5-9100'],
    keywords: ['loss on asset disposal', 'loss on disposal', 'kerugian pelepasan', 'rugi pelepasan'],
    noFallback: true,
  },
  salesDiscount: {
    label: 'Sales Discount (Contra Revenue)',
    description: 'Contra-revenue or expense for trade/cash discounts on sales invoices.',
    allowedTypes: ['Revenue', 'Expense'],
    preferredIds: ['COA-4120', 'COA-5300'],
    preferredCodes: ['4-1200', '412', '413', '53'],
    keywords: ['diskon penjualan', 'potongan penjualan', 'sales discount'],
  },
} satisfies Record<string, AccountDefaultSpec>;

export type AccountDefaultKey = keyof typeof ACCOUNT_DEFAULT_SPECS;
export type AccountDefaultsConfig = Record<AccountDefaultKey, string>;

export const DEFAULT_ACCOUNT_DEFAULTS: AccountDefaultsConfig = Object.fromEntries(
  Object.keys(ACCOUNT_DEFAULT_SPECS).map((key) => [key, '']),
) as AccountDefaultsConfig;

const normalize = (value: string | null | undefined) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const includesKeyword = (haystack: string, keywords: string[]) =>
  keywords.some((keyword) => normalize(haystack).includes(normalize(keyword)));

const byAllowedType = (account: AccountLike, key: AccountDefaultKey) => {
  const allowedTypes = ACCOUNT_DEFAULT_SPECS[key].allowedTypes as readonly AccountTypeValue[];
  // Case-insensitive: UI-normalised accounts carry 'Liability' while rows
  // straight from Prisma carry the enum 'LIABILITY'.
  const accountType = String(account.type || '').toLowerCase();
  return allowedTypes.some((allowed) => allowed.toLowerCase() === accountType);
};

export const isSelectableAccount = (account: AccountLike | null | undefined) =>
  Boolean(account?.isActive && account?.isPostable);

export function isAccountUsableForRole(account: AccountLike | null | undefined, key: AccountDefaultKey) {
  return Boolean(account && isSelectableAccount(account) && byAllowedType(account, key));
}

function resolvePreferredMatch(accounts: AccountLike[], key: AccountDefaultKey, allowFallback = true) {
  if (key === 'bankAsset') {
    // Preferred IDs/codes remain authoritative, but a substring or an arbitrary
    // first asset must not turn employee advances/receivables into a bank default.
    const candidates = accounts.filter((account) => isAccountUsableForRole(account, key));
    const spec = ACCOUNT_DEFAULT_SPECS.bankAsset;
    for (const id of spec.preferredIds) {
      if (candidates.some((account) => account.id === id)) return id;
    }
    for (const code of spec.preferredCodes) {
      const match = candidates.find((account) => normalize(account.code) === normalize(code));
      if (match) return match.id;
    }
    const cashIds = new Set(selectCashAccounts(accounts.map((account) => ({ ...account, parentId: account.parentId ?? null }))).map((account) => account.id));
    return candidates.find((account) => cashIds.has(account.id))?.id || '';
  }
  const spec: AccountDefaultSpec = ACCOUNT_DEFAULT_SPECS[key];
  const candidates = accounts.filter((account) => isAccountUsableForRole(account, key));

  const byId = spec.preferredIds?.find((preferredId) => candidates.some((account) => account.id === preferredId));
  if (byId) return candidates.find((account) => account.id === byId)?.id || '';

  const byCode = spec.preferredCodes?.find((preferredCode) =>
    candidates.some((account) => normalize(account.code) === normalize(preferredCode)),
  );
  if (byCode) {
    return candidates.find((account) => normalize(account.code) === normalize(byCode))?.id || '';
  }

  if (spec.keywords?.length) {
    // allowedTypes is listed in order of preference: with both a contra-revenue
    // and an expense "Sales Returns" account, the revenue one wins.
    for (const type of spec.allowedTypes) {
      const keywordMatch = candidates.find((account) =>
        String(account.type).toLowerCase() === type.toLowerCase()
        && includesKeyword(`${account.code} ${account.name}`, spec.keywords || []),
      );
      if (keywordMatch) return keywordMatch.id;
    }
  }

  if (spec.noFallback || !allowFallback) return '';
  return candidates[0]?.id || '';
}

export function resolveAccountDefaultId(
  accounts: AccountLike[],
  settings: Partial<AccountDefaultsConfig> | undefined,
  key: AccountDefaultKey,
) {
  const configuredId = settings?.[key];
  const configuredAccount = accounts.find((account) => account.id === configuredId);
  if (isAccountUsableForRole(configuredAccount, key)) {
    return configuredAccount?.id || '';
  }

  return resolvePreferredMatch(accounts, key);
}

/**
 * The account a role is explicitly configured to, or one that its preferred
 * ids, codes or keywords identify — never the "first account of an allowed
 * type" last resort. For reporting, where a guess would mislabel an account
 * (e.g. Sales Revenue as other income), an unconfigured role resolves to ''.
 * A configured account counts even when inactive: it still carries history.
 */
export function resolveAccountDefaultIdWithoutFallback(
  accounts: AccountLike[],
  settings: Partial<AccountDefaultsConfig> | undefined,
  key: AccountDefaultKey,
) {
  const configured = accounts.find((account) => account.id === settings?.[key]);
  if (configured && byAllowedType(configured, key)) return configured.id;
  return resolvePreferredMatch(accounts, key, false);
}

export function resolveAccountDefaults(
  accounts: AccountLike[],
  settings: Partial<AccountDefaultsConfig> | undefined,
) {
  return Object.keys(ACCOUNT_DEFAULT_SPECS).reduce((resolved, key) => {
    const accountKey = key as AccountDefaultKey;
    resolved[accountKey] = resolveAccountDefaultId(accounts, settings, accountKey);
    return resolved;
  }, { ...DEFAULT_ACCOUNT_DEFAULTS });
}

/**
 * Load the org's user-configured account defaults from the database.
 * Returns an empty object if the org has no overrides — `resolveAccountDefaultId`
 * then falls back to auto-detection (preferredIds → preferredCodes → keywords).
 *
 * The whitelist on known keys defends against arbitrary JSON written historically.
 */
export async function loadOrgAccountDefaults(
  tx: { organization: { findUnique: (args: any) => Promise<any> } },
  orgId: string,
): Promise<Partial<AccountDefaultsConfig>> {
  const org = await tx.organization.findUnique({
    where: { id: orgId },
    select: { accountDefaults: true },
  });
  const raw = org?.accountDefaults;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<AccountDefaultsConfig> = {};
  for (const key of Object.keys(ACCOUNT_DEFAULT_SPECS) as AccountDefaultKey[]) {
    const v = (raw as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.length > 0) out[key] = v;
  }
  return out;
}

export function resolveBankLinkedAssetAccountId(
  bankAccounts: BankAccountLike[],
  accounts: AccountLike[],
  settings: Partial<AccountDefaultsConfig> | undefined,
  bankId: string | null | undefined,
) {
  const bank = bankAccounts.find((account) => account.id === bankId);
  if (!bank || bank.isActive === false) return resolveAccountDefaultId(accounts, settings, 'bankAsset');

  const candidates = accounts.filter((account) => isAccountUsableForRole(account, 'bankAsset'));
  // Codes shorter than three characters are too broad to identify a GL asset.
  // Prefer exact identifiers, then whole words/phrases, and never pick the first
  // account when a Banking identifier matches multiple assets.
  const identifiers = [bank.code, bank.name, bank.bankName]
    .map(value => normalize(value))
    .filter(value => value.replace(/\s/g, '').length >= 3);
  for (const identifier of identifiers) {
    const exact = candidates.filter(account =>
      normalize(account.code) === identifier || normalize(account.name) === identifier,
    );
    if (exact.length === 1) return exact[0].id;
    if (exact.length > 1) continue;
    const matched = candidates.filter(account =>
      ` ${normalize(`${account.code} ${account.name}`)} `.includes(` ${identifier} `),
    );
    if (matched.length === 1) return matched[0].id;
  }

  return resolveAccountDefaultId(accounts, settings, 'bankAsset');
}

/** Same accepted GL cash accounts for both payment pickers and posting guards.
 * Bank mappings come from the organization's Banking configuration, never a
 * request-provided list of allowed GL IDs.
 */
export function selectPaymentCashAccounts<T extends CashAccountLike & { isActive: boolean }>(
  accounts: T[],
  bankAccounts: BankAccountLike[],
  settings: Partial<AccountDefaultsConfig> | undefined,
): T[] {
  const defaultId = resolveAccountDefaultId(accounts, settings, 'bankAsset');
  const linkedIds = bankAccounts.filter(bank => bank.isActive !== false).map(bank =>
    resolveBankLinkedAssetAccountId(bankAccounts, accounts, settings, bank.id),
  );
  return selectReceiptDepositAccounts(accounts, defaultId, linkedIds);
}

/** Cash-flow reporting includes inactive accounts with historical balances.
 * Banking mappings use the same resolver as posting; identifiers may be ambiguous.
 */
export function selectCashFlowAccountIds(
  accounts: AccountLike[],
  bankAccounts: BankAccountLike[],
  settings: Partial<AccountDefaultsConfig>,
): string[] {
  const historicalAccounts = accounts.map(account => ({ ...account, isActive: true }));
  const banks = bankAccounts.map(bank => ({ ...bank, isActive: true }));
  const ids = new Set(selectCashAccounts(historicalAccounts.map(account => ({ ...account, parentId: account.parentId ?? null }))).map(account => account.id));
  const defaultId = resolveAccountDefaultId(historicalAccounts, settings, 'bankAsset');
  if (defaultId) ids.add(defaultId);
  for (const bank of banks) {
    const id = resolveBankLinkedAssetAccountId(banks, historicalAccounts, settings, bank.id);
    if (id) ids.add(id);
  }
  // A reviewed cash header applies to unclassified postable descendants.
  const byId = new Map(accounts.map(account => [account.id, account]));
  for (const account of accounts) {
    if (account.cashFlowClass || !account.isPostable || account.type !== 'ASSET') continue;
    const seen = new Set<string>([account.id]);
    let parentId = account.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent || parent.type !== 'ASSET') break;
      if (parent.cashFlowClass) {
        if (parent.cashFlowClass === 'CASH') ids.add(account.id);
        break;
      }
      parentId = parent.parentId;
    }
  }
  // A reviewed classification always overrides legacy names and inferred mappings.
  for (const account of accounts) {
    if (!account.isPostable || account.type !== 'ASSET') { ids.delete(account.id); continue; }
    if (account.cashFlowClass === 'CASH') ids.add(account.id);
    else if (account.cashFlowClass) ids.delete(account.id);
  }
  return [...ids];
}
