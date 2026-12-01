/**
 * GL + inventory posting for PurchaseReturn approval.
 *
 * The return is booked at its AGREED value, the amount the supplier will credit
 * (net of tax, from the source bill's price), not at stock cost (#220):
 *
 *   DR apReturn (clearing)       agreed net of every returned line
 *   CR Inventory                 carrying cost of returned stock (FIFO/WA)
 *   CR original bill account     agreed net of non-stock lines (service, expense)
 *   DR/CR apReturnVariance       agreed net − carrying cost of stock lines
 *
 * The linked DebitNote then posts DR A/P (gross) / CR apReturn (net) / CR input
 * tax, so the clearing account nets to zero exactly when the supplier credits
 * the agreed amount. Whatever remains in it is a real open claim: goods sent
 * back, credit not yet (fully) received. Tax lives entirely on the debit note.
 *
 * Voiding reverses this whole entry (see return-void.ts) and is blocked while
 * an applied debit note exists.
 *
 * Idempotent: short-circuits when purchaseReturn.journalEntryId is already set.
 */
import type { Prisma } from '@prisma/client';
import { InventoryDocumentType } from '@prisma/client';
import { postJournalEntry } from './journal-posting';
import { resolveAccountDefaultId, loadOrgAccountDefaults } from './account-defaults';
import { calculateAndPostCOGS, lockInventoryItems } from './inventory-costing';
import { toNumber } from './money';
import { MoneyDecimal, allocateRoundedAmount, roundMoneyDecimal } from './money-decimal';
import { lockPurchaseReturns } from './purchase-return-amounts';
import { ApiError } from './errors';
import { lotsWithBookValue } from './item-posting-accounts';
import { assertPeriodOpen } from './period-guard';
import type { TransactionDateGuardOptions } from './transaction-date-policy';

type Tx = Prisma.TransactionClient;

export async function postPurchaseReturnOnApproval(
  tx: Tx,
  purchaseReturnId: string,
  opts: TransactionDateGuardOptions = {},
): Promise<void> {
  const initial = await tx.purchaseReturn.findUnique({ where: { id: purchaseReturnId }, select: { organizationId: true, billId: true } });
  if (!initial) return;
  await lockPurchaseReturns(tx, initial.organizationId, initial.billId);
  const pr = await tx.purchaseReturn.findUnique({
    where: { id: purchaseReturnId },
    include: { lines: true },
  });
  if (!pr || pr.journalEntryId || pr.postedAt) return;
  if (pr.billId !== initial.billId) throw new ApiError('Purchase return changed its source bill; retry posting', 409);
  if (pr.status === 'VOID') throw new ApiError('Cannot post a voided purchase return', 422);

  // Refuse to post inventory/GL into a closed/locked accounting period.
  await assertPeriodOpen(tx, pr.organizationId, pr.returnDate, opts);

  const itemIds = pr.lines
    .map((l) => l.itemId)
    .filter((x): x is string => Boolean(x));

  const inventoryItems = itemIds.length
    ? await tx.item.findMany({
        where: {
          id: { in: itemIds },
          organizationId: pr.organizationId,
          type: { in: ['PRODUCT', 'RAW_MATERIAL'] },
        },
        select: { id: true },
      })
    : [];
  const inventoryItemIds = new Set(inventoryItems.map((i) => i.id));
  // Match invoice posting/corrections: acquire all shared stock locks in one
  // global order before consuming any line, regardless of document line order.
  await lockInventoryItems(tx, pr.organizationId, [...inventoryItemIds]);

  const zero = new MoneyDecimal(0);
  // Agreed net per line, as recorded when the return was valued. Legacy rows
  // without a per-line tax share the header tax by line total, as elsewhere.
  const legacyTaxes = pr.lines.some(line => line.taxAmount == null)
    ? allocateRoundedAmount(pr.applyTax ? pr.taxAmount : zero, pr.lines.map(line => line.lineTotal))
    : [];
  const agreedNet = (index: number) => {
    const line = pr.lines[index];
    const tax = line.taxAmount ?? legacyTaxes[index] ?? zero;
    return MoneyDecimal.max(0, pr.taxIncluded ? new MoneyDecimal(line.lineTotal).minus(tax) : new MoneyDecimal(line.lineTotal));
  };

  let totalConsumedCost = zero;
  let agreedStock = zero;
  let agreedTotal = zero;
  const inventoryByAccount = new Map<string, Prisma.Decimal>();
  const nonStockLines: Array<{ index: number; amount: Prisma.Decimal }> = [];
  for (const [index, line] of pr.lines.entries()) {
    const qty = toNumber(line.qtyReturn);
    if (qty <= 0) continue;
    const agreed = agreedNet(index);
    agreedTotal = agreedTotal.plus(agreed);
    if (!line.itemId || !inventoryItemIds.has(line.itemId)) {
      // Every returned non-stock line is checked against its bill line, even at
      // a zero price: a fixed-asset purchase must never be returned this way.
      nonStockLines.push({ index, amount: agreed });
      continue;
    }
    agreedStock = agreedStock.plus(agreed);
    // A return removes stock already on the books. Do not infer its account
    // from today's item settings or company defaults. Refuse an ambiguous pool.
    const lots = await tx.inventoryLot.findMany({
      where: { organizationId: pr.organizationId, itemId: line.itemId, warehouseId: pr.warehouseId ?? null, qtyBalance: { gt: 0 } },
      include: { inboundLedgerEntry: { select: { inventoryPostingAccountId: true } } },
    });
    const valuedLots = lotsWithBookValue(lots);
    const recorded = new Set(valuedLots.map(lot => lot.inboundLedgerEntry?.inventoryPostingAccountId).filter((id): id is string => Boolean(id)));
    const missing = valuedLots.some(lot => !lot.inboundLedgerEntry?.inventoryPostingAccountId);
    if (recorded.size > 1) throw new ApiError('Stock spans multiple recorded inventory accounts. Review its account history before posting this return.', 422);
    const inventoryAccountId = [...recorded][0] ?? null;
    // calculateAndPostCOGS performs FIFO/WA consumption + writes the outbound
    // InventoryLedgerEntry. It does NOT post a JournalEntry — we do that
    // ourselves below for the GL leg.
    const cost = await calculateAndPostCOGS(
      tx,
      pr.organizationId,
      line.itemId,
      pr.warehouseId ?? null,
      qty,
      InventoryDocumentType.PURCHASE_RETURN,
      pr.id,
      pr.returnDate,
      { inventoryPostingAccountId: inventoryAccountId },
    );
    if (cost > 0 && (missing || !inventoryAccountId)) throw new ApiError('Original stock account history is unavailable. Review the historical stock before posting this return.', 422);
    if (cost > 0 && inventoryAccountId) inventoryByAccount.set(inventoryAccountId, new MoneyDecimal(inventoryByAccount.get(inventoryAccountId) ?? 0).plus(cost));
    totalConsumedCost = totalConsumedCost.plus(cost);
  }
  // Post-precision amounts per inventory account; the total is their sum, so
  // the inventory credits and the variance below always agree to the cent.
  for (const [accountId, amount] of inventoryByAccount) inventoryByAccount.set(accountId, roundMoneyDecimal(amount));
  totalConsumedCost = [...inventoryByAccount.values()].reduce((sum, amount) => sum.plus(amount), zero);

  // Match non-stock lines to their bill lines before anything can short-circuit,
  // so the fixed-asset refusal applies whatever the price.
  const nonStockSources = new Map<number, { accountId: string | null }>();
  if (nonStockLines.length) {
    const billLines = await tx.billLine.findMany({
      where: { billId: pr.billId, bill: { organizationId: pr.organizationId } },
      select: { id: true, lineNo: true, itemId: true, description: true, unit: true, accountId: true, assetId: true, bill: { select: { id: true, number: true } } },
    });
    for (const { index, amount } of nonStockLines) {
      const line = pr.lines[index];
      const source = billLines.find(b => b.id === line.lineKey
          || `${b.bill.number}-${b.lineNo}` === line.lineKey || `${b.bill.id}-${b.lineNo}` === line.lineKey)
        ?? (() => {
          // Same fallback match, unit default included, as the return valuation.
          const matches = billLines.filter(b => (!line.itemId || line.itemId === b.itemId)
            && b.description === line.description && b.unit === (line.unit || 'PCS'));
          return matches.length === 1 ? matches[0] : undefined;
        })();
      if (source?.assetId) throw new ApiError(`"${line.description}" was purchased as a fixed asset. Record its disposal instead of a purchase return.`, 422);
      if (!source) {
        if (amount.gt(0)) throw new ApiError(`Return line "${line.description}" does not match a line on its bill. Review the return before posting.`, 422);
        continue;
      }
      nonStockSources.set(index, { accountId: source.accountId });
    }
  }

  if (totalConsumedCost.lte(0) && agreedTotal.lte(0)) {
    // Nothing of value moved (e.g. a zero-price return of zero-cost stock).
    await tx.purchaseReturn.update({
      where: { id: pr.id },
      data: { postedAt: new Date() },
    });
    return;
  }

  const accounts = await tx.account.findMany({
    where: { organizationId: pr.organizationId, isActive: true },
    select: { id: true, code: true, name: true, type: true, isActive: true, isPostable: true },
  });
  const settings = await loadOrgAccountDefaults(tx, pr.organizationId);
  const lines: Array<{ accountId: string; description: string; debit: Prisma.Decimal; credit: Prisma.Decimal }> = [];

  if (agreedTotal.gt(0)) {
    // A chosen account must be an active, postable account of this company
    // (`accounts` holds only this company's active accounts).
    if (pr.returnAccountId && !accounts.some(a => a.id === pr.returnAccountId && a.isPostable)) {
      throw new ApiError('The purchase returns account on this return must be an active, postable account in this company.', 422);
    }
    const apReturnAccountId = pr.returnAccountId ?? resolveAccountDefaultId(accounts, settings, 'apReturn');
    if (!apReturnAccountId) {
      throw new ApiError('Choose a purchase returns clearing account in Settings before posting this return.', 422);
    }
    lines.push({ accountId: apReturnAccountId, description: `Purchase return clearing - ${pr.number}`, debit: agreedTotal, credit: zero });
  }
  for (const [accountId, amount] of inventoryByAccount) {
    // A sub-cent cost rounds to zero: no line; the variance absorbs it.
    if (amount.gt(0)) lines.push({ accountId, description: `Inventory removal - ${pr.number}`, debit: zero, credit: amount });
  }

  // Non-stock lines reverse the account their bill line was charged to, with
  // the same fallback the bill used for an uncoded line.
  const postable = new Set(accounts.filter(a => a.isPostable).map(a => a.id));
  const fallbackExpenseId = resolveAccountDefaultId(accounts, settings, 'cogsExpense');
  const nonStockByAccount = new Map<string, Prisma.Decimal>();
  for (const { index, amount } of nonStockLines) {
    const source = nonStockSources.get(index);
    if (!source || amount.lte(0)) continue;
    const accountId = source.accountId && postable.has(source.accountId) ? source.accountId : fallbackExpenseId;
    if (!accountId) throw new ApiError('Configure an account for every returned non-stock line before posting.', 422);
    nonStockByAccount.set(accountId, new MoneyDecimal(nonStockByAccount.get(accountId) ?? 0).plus(amount));
  }
  for (const [accountId, amount] of nonStockByAccount) {
    lines.push({ accountId, description: `Purchase return - ${pr.number}`, debit: zero, credit: amount });
  }

  // Agreed (supplier) value vs. carrying cost of the stock that left.
  const variance = agreedStock.minus(totalConsumedCost);
  if (!variance.isZero()) {
    const varianceAccountId = resolveAccountDefaultId(accounts, settings, 'apReturnVariance');
    if (!varianceAccountId) {
      throw new ApiError('Choose a purchase return variance account in Settings: the supplier credit differs from the stock cost of this return.', 422);
    }
    lines.push({
      accountId: varianceAccountId,
      description: `Purchase return cost difference - ${pr.number}`,
      debit: variance.lt(0) ? variance.neg() : zero,
      credit: variance.gt(0) ? variance : zero,
    });
  }

  const je = await postJournalEntry(tx, {
    organizationId: pr.organizationId,
    date: pr.returnDate,
    memo: `Purchase return inventory: ${pr.number}`,
    lines,
  });

  await tx.purchaseReturn.update({
    where: { id: pr.id },
    data: { journalEntryId: je.id, postedAt: new Date() },
  });
}
