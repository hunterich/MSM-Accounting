// Module grouping for the two-level workspace (Accurate-style):
//   row 1 = modules, row 2 = the active module's document tabs.
// A tab's moduleKey decides which top-level module tab it lives under.
import type { TabTarget } from './types';

/** The module a tab belongs to. AR entities are document modules; everything
 *  else is a "page" module keyed by its area. */
export function moduleKeyOf(t: TabTarget): string {
    if (t.module === 'reports') return 'reports'; // every report sub-tab (entity = report id) folds into one module slot
    if (t.module === 'ar') return `ar/${t.entity}`;
    if (t.module === 'ap') return `ap/${t.entity}`;
    if (t.module === 'page') return `page:${t.recordId}`; // recordId holds the page module key
    return t.module;
}

/** Document modules show a second row (catalog + records + new). Page modules
 *  render a single screen via <Outlet/> with no second row. */
const DOC_MODULE_TITLES: Record<string, string> = {
    'ar/sales-order': 'Sales orders',
    'ar/invoice': 'Invoices',
    'ar/customer': 'Customers',
    'ar/payment': 'Payments (AR)',
    'ar/credit-note': 'Returns & credits',
    'ar/delivery-note': 'Delivery notes',
    'stock-count': 'Stock counts',
    'banking': 'Banking',
    'reports': 'Reports',
    'ap/purchase-order': 'Purchase orders',
    'ap/bill': 'Bills',
    'ap/payment': 'Payments (AP)',
    'ap/vendor': 'Vendors',
    'ap/debit-note': 'Returns & debits',
};

export function isDocumentModule(moduleKey: string): boolean {
    return moduleKey in DOC_MODULE_TITLES;
}

export function docModuleTitle(moduleKey: string): string | undefined {
    return DOC_MODULE_TITLES[moduleKey];
}

/** Per-document-module config for the second row's catalog + "New" actions. */
export const DOC_MODULES: Record<string, {
    module: string;
    entity: string;
    title: string;
    newLabel?: string;
    listPath: string;
    newPath?: string;
    /** Permission module whose `create` right shows the tab bar's "New" button. */
    permission?: string;
}> = {
    'ar/sales-order': { module: 'ar', entity: 'sales-order', title: 'Sales orders', newLabel: 'New sales order', listPath: '/ar/sales-orders', newPath: '/ar/sales-orders/new', permission: 'ar_sales_orders' },
    'ar/invoice': { module: 'ar', entity: 'invoice', title: 'Invoices', newLabel: 'New invoice', listPath: '/ar/invoices', newPath: '/ar/invoices/new', permission: 'ar_invoices' },
    'ar/customer': { module: 'ar', entity: 'customer', title: 'Customers', newLabel: 'New customer', listPath: '/ar/customers', newPath: '/ar/customers/new', permission: 'ar_customers' },
    'ar/payment': { module: 'ar', entity: 'payment', title: 'Payments (AR)', newLabel: 'Record payment', listPath: '/ar/payments', newPath: '/ar/payments/new', permission: 'ar_payments' },
    'ar/credit-note': { module: 'ar', entity: 'credit-note', title: 'Returns & credits', newLabel: 'New sales return', listPath: '/ar/credits', newPath: '/ar/returns/new', permission: 'ar_credits' },
    'ar/delivery-note': { module: 'ar', entity: 'delivery-note', title: 'Delivery notes', newLabel: 'New delivery note', listPath: '/ar/delivery-notes', newPath: '/ar/delivery-notes/new', permission: 'ar_sales_orders' },
    'stock-count': { module: 'stock-count', entity: 'count', title: 'Stock counts', newLabel: 'New count', listPath: '/inventory/counts', newPath: '/inventory/counts/new', permission: 'inv_adj' },
    // No tab-bar "New": the Banking header offers Payment, Receive and Transfer side by side.
    'banking': { module: 'banking', entity: 'transaction', title: 'Banking', listPath: '/banking' },
    'reports': { module: 'reports', entity: 'catalog', title: 'Reports', listPath: '/reports' },
    'ap/purchase-order': { module: 'ap', entity: 'purchase-order', title: 'Purchase orders', newLabel: 'New PO', listPath: '/ap/pos', newPath: '/ap/pos/new', permission: 'ap_pos' },
    'ap/bill': { module: 'ap', entity: 'bill', title: 'Bills', newLabel: 'New bill', listPath: '/ap/bills', newPath: '/ap/bills/new', permission: 'ap_bills' },
    'ap/payment': { module: 'ap', entity: 'payment', title: 'Payments (AP)', newLabel: 'Pay bills', listPath: '/ap/payments', newPath: '/ap/payments/new', permission: 'ap_payments' },
    'ap/vendor': { module: 'ap', entity: 'vendor', title: 'Vendors', newLabel: 'Add vendor', listPath: '/ap/vendors', newPath: '/ap/vendors/new?mode=create', permission: 'ap_vendors' },
    'ap/debit-note': { module: 'ap', entity: 'debit-note', title: 'Returns & debits', newLabel: 'New purchase return', listPath: '/ap/debits', newPath: '/ap/returns/new', permission: 'ap_debits' },
};

/**
 * A credit/debit note spawned by a just-saved return has no record id yet, and
 * its prefill is a whole document payload that cannot ride in a URL. The tab
 * carries the payload in its `draft`; these build the matching tab recordId and
 * deep-link path so the URL still names which return the note came from.
 */
export function pendingNoteRecordId(kind: 'credit' | 'debit', returnKey: string): string {
    return `new-${kind}:${returnKey}`;
}

export function pendingNotePath(kind: 'credit' | 'debit', returnKey: string): string {
    const base = kind === 'credit' ? '/ar/credits/new' : '/ap/debits/new';
    return `${base}?fromReturn=${encodeURIComponent(returnKey)}`;
}

/**
 * Routes that must not become workspace tabs: the Forbidden page (a tab
 * literally titled "403" used to appear) and the bare area paths the router
 * immediately redirects (`/ar` → `/ar/sales-orders` left an "Ar" tab behind).
 * The shell skips these, and the content host renders them straight from the
 * router instead of through a tab.
 */
const TABLESS_PATHS = new Set(['/403', '/ar', '/ap', '/inventory', '/hr', '/ar/subscriptions']);

export function isTablessPath(path: string): boolean {
    return TABLESS_PATHS.has(path.replace(/\/+$/, '') || '/');
}

/** Banking's "new" forms are one tab per action (recordId `new:<action>`). */
const BANKING_NEW_FORMS: Record<string, { action: 'expense' | 'income' | 'transfer' | 'account'; title: string }> = {
    '/banking/payment': { action: 'expense', title: 'New payment' },
    '/banking/expense': { action: 'expense', title: 'New payment' },
    '/banking/receive': { action: 'income', title: 'New receipt' },
    '/banking/income': { action: 'income', title: 'New receipt' },
    '/banking/transfer': { action: 'transfer', title: 'New transfer' },
    '/banking/account': { action: 'account', title: 'Add account' },
};

export interface NewDocumentTabSpec {
    kind: 'doc-form';
    target: TabTarget;
    title: string;
    path: string;
}

/**
 * The tab a "new document" URL stands for — `/ar/invoices/new`,
 * `/banking/payment`, … — or null when the URL is not one of those.
 *
 * The "New" buttons open these tabs directly and then sync the URL, so the
 * shell's route→tab mapping used to ignore the paths on purpose. A pasted or
 * bookmarked link, or a new browser tab, then landed on "No open tabs". The
 * shell uses this to open (or focus) the same tab the button would.
 *
 * Any query parameter other than `mode` names an existing record
 * (`?billId=`, `?returnId=`, `?fromReturn=`); those stay with the per-module
 * mapping, so this returns null for them.
 */
export function newDocumentTabForPath(path: string, params: URLSearchParams): NewDocumentTabSpec | null {
    for (const key of params.keys()) {
        if (key !== 'mode') return null;
    }
    const banking = BANKING_NEW_FORMS[path];
    if (banking) {
        return {
            kind: 'doc-form',
            target: { module: 'banking', entity: 'transaction', recordId: `new:${banking.action}`, mode: 'create' },
            title: banking.title,
            path,
        };
    }
    const doc = Object.values(DOC_MODULES).find((m) => m.newPath && m.newPath.split('?')[0] === path);
    if (!doc || !doc.newPath) return null;
    return {
        kind: 'doc-form',
        target: { module: doc.module, entity: doc.entity, recordId: null, mode: 'create' },
        title: doc.newLabel ?? 'New',
        path: doc.newPath,
    };
}

// Map a non-AR route to its page module (one top tab per area; navigating
// within the area updates that tab's path). Longest-prefix match.
const PAGE_MODULES: Array<[string, { key: string; title: string }]> = [
    ['/banking/reconciliation', { key: 'reconciliation', title: 'Reconciliation' }],
    ['/reports/bank-reconciliation', { key: 'reports-reconciliation', title: 'Bank reconciliation' }],
    ['/settings', { key: 'settings', title: 'Settings' }],
    ['/company-setup', { key: 'company', title: 'Company setup' }],
    ['/integrations', { key: 'integrations', title: 'Integrations' }],
    ['/inventory', { key: 'inventory', title: 'Inventory' }],
    ['/ap/receiving', { key: 'receiving', title: 'Receive goods' }],
    ['/ap/supplier-prices', { key: 'supplier-prices', title: 'Supplier Prices' }],
    ['/ap', { key: 'purchases', title: 'Purchases' }],
    ['/ar/recurring', { key: 'recurring', title: 'Recurring billing' }],
    ['/ar/approvals', { key: 'approvals', title: 'Approvals' }],
    ['/hr', { key: 'hr', title: 'HR & payroll' }],
    ['/assets', { key: 'assets', title: 'Assets' }],
    ['/gl', { key: 'gl', title: 'General ledger' }],
];

export function pageModuleForPath(path: string): { key: string; title: string } {
    if (path === '/') return { key: 'dashboard', title: 'Dashboard' };
    const hit = PAGE_MODULES.find(([prefix]) => path.startsWith(prefix));
    if (hit) return hit[1];
    const seg = path.split('/').filter(Boolean)[0] || 'page';
    return { key: seg, title: seg.charAt(0).toUpperCase() + seg.slice(1).replace(/-/g, ' ') };
}
