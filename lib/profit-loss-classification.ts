import { resolveAccountDefaultIdWithoutFallback, type AccountDefaultKey, type AccountDefaultsConfig } from './account-defaults';

/**
 * Where a revenue or expense account appears on the profit and loss statement
 * (#241). Accounts not in the map are ordinary revenue or operating expenses.
 *
 *   Revenue (net of returns and discounts)
 * − Cost of goods sold                    = Gross profit
 * − Operating expenses                    = Operating profit
 * + Other income − Other expenses         = Net profit
 *
 * The schema has only five account types, so the split comes from:
 *   1. the account's report group, when it names a P&L line (explicit wins,
 *      including an explicit operating group); a group that only repeats the
 *      account type counts as unset, and then an exact account name such as
 *      "Harga Pokok Penjualan" is used instead;
 *   2. otherwise the accounts the posting engine already uses for those roles
 *      (configured in Settings or identified by code/keyword, never guessed);
 *   3. for COGS, also every account an item posts its cost of sales to.
 */
export type ProfitLossLine = 'COGS' | 'OTHER_INCOME' | 'OTHER_EXPENSE';

type ClassifiableAccount = {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
  isPostable: boolean;
  reportGroup?: string | null;
};

const COGS_GROUP = /^(cogs|cost of goods sold|cost of sales|hpp|harga pokok penjualan|beban pokok penjualan)$/;
const OTHER_INCOME_GROUP = /^(other income|other revenue|non[- ]?operating income|pendapatan lain|pendapatan lain[- ]lain|pendapatan di luar usaha)$/;
const OTHER_EXPENSE_GROUP = /^(other expenses?|non[- ]?operating expenses?|beban lain|beban lain[- ]lain|beban di luar usaha)$/;
const OPERATING_GROUP = /^(revenue|sales|sales revenue|operating revenue|pendapatan|pendapatan usaha|penjualan|operating expenses?|expenses?|beban|beban usaha|beban operasional)$/;

const COGS_ROLES: AccountDefaultKey[] = ['cogsExpense', 'inventoryAdjustment', 'apReturnVariance'];
const OTHER_INCOME_ROLES: AccountDefaultKey[] = ['arPenalty', 'apDiscount', 'assetDisposalGain'];
const OTHER_EXPENSE_ROLES: AccountDefaultKey[] = ['assetDisposalLoss'];

const normalizeGroup = (group: string | null | undefined) =>
  String(group ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function classifyProfitLossAccounts(
  accounts: readonly ClassifiableAccount[],
  settings: Partial<AccountDefaultsConfig> | undefined,
  itemCogsAccountIds: Iterable<string | null | undefined> = [],
): Map<string, ProfitLossLine> {
  const lines = new Map<string, ProfitLossLine>();
  const explicit = new Set<string>();
  const kind = (account: ClassifiableAccount) => String(account.type).toUpperCase();

  for (const account of accounts) {
    // A group that only repeats the account type (the standard chart writes
    // 'REVENUE' / 'EXPENSE') says nothing; fall back to an exact account name
    // such as "Harga Pokok Penjualan", as the dashboard always has.
    const rawGroup = normalizeGroup(account.reportGroup);
    const unset = !rawGroup || rawGroup === kind(account).toLowerCase();
    const group = unset ? normalizeGroup(account.name) : rawGroup;
    if (!group) continue;
    if (unset && OPERATING_GROUP.test(group)) continue;
    if (kind(account) === 'EXPENSE' && COGS_GROUP.test(group)) lines.set(account.id, 'COGS');
    else if (kind(account) === 'REVENUE' && OTHER_INCOME_GROUP.test(group)) lines.set(account.id, 'OTHER_INCOME');
    else if (kind(account) === 'EXPENSE' && OTHER_EXPENSE_GROUP.test(group)) lines.set(account.id, 'OTHER_EXPENSE');
    else if (!OPERATING_GROUP.test(group)) continue;
    explicit.add(account.id);
  }

  const byId = new Map(accounts.map((account) => [account.id, account]));
  const assign = (id: string | null | undefined, line: ProfitLossLine, type: 'REVENUE' | 'EXPENSE') => {
    const account = id ? byId.get(id) : undefined;
    if (!account || explicit.has(account.id) || lines.has(account.id) || kind(account) !== type) return;
    lines.set(account.id, line);
  };
  const mutable = accounts as ClassifiableAccount[];
  for (const role of COGS_ROLES) assign(resolveAccountDefaultIdWithoutFallback(mutable, settings, role), 'COGS', 'EXPENSE');
  for (const id of itemCogsAccountIds) assign(id, 'COGS', 'EXPENSE');
  for (const role of OTHER_INCOME_ROLES) assign(resolveAccountDefaultIdWithoutFallback(mutable, settings, role), 'OTHER_INCOME', 'REVENUE');
  for (const role of OTHER_EXPENSE_ROLES) assign(resolveAccountDefaultIdWithoutFallback(mutable, settings, role), 'OTHER_EXPENSE', 'EXPENSE');
  return lines;
}

type ClassificationDb = {
  item: { findMany(args: { where: { organizationId: string; cogsAccountId: { not: null } }; select: { cogsAccountId: true }; distinct: ['cogsAccountId'] }): Promise<Array<{ cogsAccountId: string | null }>> };
};

/** Classification for one company, from its account defaults and item COGS accounts. */
export async function loadProfitLossClassification(
  db: ClassificationDb,
  orgId: string,
  accounts: readonly ClassifiableAccount[],
  settings: Partial<AccountDefaultsConfig> | undefined,
): Promise<Map<string, ProfitLossLine>> {
  const items = await db.item.findMany({
    where: { organizationId: orgId, cogsAccountId: { not: null } },
    select: { cogsAccountId: true },
    distinct: ['cogsAccountId'],
  });
  return classifyProfitLossAccounts(accounts, settings, items.map((item) => item.cogsAccountId));
}
