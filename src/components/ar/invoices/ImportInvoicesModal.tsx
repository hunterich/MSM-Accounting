import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import Modal from '../../UI/Modal';
import Button from '../../UI/Button';
import Table from '../../UI/Table';
import SearchableSelect from '../../UI/SearchableSelect';
import { PAYMENT_CHOICES } from './importPaymentChoices';
import { Upload, CheckCircle, AlertTriangle, ArrowLeft, ArrowRight, Loader, PackageX, XCircle, Search } from 'lucide-react';
import {
    useEcommerceConnections,
    useUpdateEcommerceConnection,
    useImportMarketplaceOrders,
    usePreviewMarketplaceOrders,
    type MarketplaceImportResult,
    type MarketplaceImportPreviewPayload,
    type MarketplaceImportPreviewResult,
} from '../../../hooks/useIntegrations';
import { useItemSkuIndex, useCreateItem } from '../../../hooks/useInventory';
import { detectPlatformFromHeaders } from '../../../utils/marketplaceFormat';
import { shopeePaymentMode } from '@/lib/marketplace-payment-mode';
import { normalizeHeader } from '../../../utils/headerUtils';
import {
    parseShopeeExcel,
    buildProductKey,
    inventorySkuFor,
    type ShopeeParseResult,
    type UniqueProduct,
    type HeaderResolution,
} from '../../../utils/shopeeImport';
import { formatIDR } from '../../../utils/formatters';
import type { EcommerceConnection } from '../../../types';
import { useAuthStore } from '../../../stores/useAuthStore';
import { DRAFT_FLUSH_EVENT, useAccessScheduleStore } from '../../../stores/useAccessScheduleStore';
import { importRecoveryKey, readImportRecovery, writeImportRecovery } from '../../../lib/importRecovery';
import { importMarketplaceBatches, MarketplaceBatchError } from '../../../utils/marketplaceImportBatches';
import { previewMarketplaceBatches } from '../../../utils/marketplacePreviewBatches';
import { businessToday } from '../../../utils/businessDate';

// ── Wizard step discriminated union ──────────────────────────────────────────

type WizardStep =
    | 'upload'
    | 'preview'
    | 'mapping'
    | 'configure'
    | 'importing'
    | 'done';

const STEPS: WizardStep[] = ['upload', 'preview', 'mapping', 'configure', 'importing', 'done'];

interface ImportCheckpoint {
    step: WizardStep;
    shopId: string;
    parseResult: ShopeeParseResult | null;
    localMappings: Record<string, string>;
    recordPayment: boolean;
    fallbackDate: string;
    importResult: MarketplaceImportResult | null;
}

// ── Component props ───────────────────────────────────────────────────────────

interface ImportInvoicesModalProps {
    isOpen: boolean;
    onClose: () => void;
}

// ── Preview row for the Table component ──────────────────────────────────────

interface PreviewRow {
    orderNumber: string;
    buyer: string;
    itemCount: number;
    totalProductAmount: number;
    date: string | null | undefined;
    paymentMethod: string;
    review: string;
}

// ── SKU classification ────────────────────────────────────────────────────────

/** A product whose SKU matched an inactive inventory item — its orders will be
 *  rejected server-side and cannot be created/mapped. */
interface InactiveBlocked {
    product: UniqueProduct;
    sku: string;
    itemName: string;
    orderCount: number;
}

// ── Component ─────────────────────────────────────────────────────────────────

const ImportInvoicesModal: React.FC<ImportInvoicesModalProps> = ({ isOpen, onClose }) => {
    const userId = useAuthStore(s => s.user?.id) || '';
    const orgId = useAuthStore(s => s.org?.id) || '';
    const recoveryKey = importRecoveryKey(userId, orgId);
    const scheduleDenied = useAccessScheduleStore(s => s.denied);
    const [recovered] = useState(() => readImportRecovery<ImportCheckpoint>(recoveryKey));
    // Older checkpoints contain already-parsed rows, not the workbook.
    // Require a fresh parse to recover return evidence that was discarded.
    const needsReupload = Boolean(recovered?.parseResult && recovered.step !== 'done' &&
        recovered.parseResult.parsedOrders.some((order) => !Array.isArray(order.returns)));
    const { data: connectionsData } = useEcommerceConnections();
    const shops: EcommerceConnection[] = connectionsData?.data ?? [];
    const updateConnection = useUpdateEcommerceConnection();
    const importMutation = useImportMarketplaceOrders();
    const { mutateAsync: previewOrders } = usePreviewMarketplaceOrders();

    // Full, unpaginated SKU index (active + inactive) — the regular /items list
    // clamps to maxLimit:100, which would silently hide items beyond the first
    // page and break inactive-product detection on large catalogs.
    const { data: skuIndex, refetch: refetchItems } = useItemSkuIndex();
    const createItem = useCreateItem();

    // A lost response is ambiguous. Always re-preview an interrupted import;
    // never automatically repost it or trust old approval/review checkboxes.
    const [step, setStep] = useState<WizardStep>(recovered?.parseResult && !needsReupload
        ? (recovered.step === 'importing' ? 'configure' : recovered.step) : 'upload');
    const [shopId, setShopId] = useState<string>(recovered?.shopId || '');
    const [file, setFile] = useState<File | null>(null);
    const [parseResult, setParseResult] = useState<ShopeeParseResult | null>(!needsReupload ? recovered?.parseResult ?? null : null);
    const [parsing, setParsing] = useState<boolean>(false);
    const [parseError, setParseError] = useState<string>('');
    const [headerReport, setHeaderReport] = useState<HeaderResolution | null>(null);

    // Item mapping state: { [productKey]: inventoryItemId }
    const [localMappings, setLocalMappings] = useState<Record<string, string>>(recovered?.localMappings || {});
    const [creatingItems, setCreatingItems] = useState<boolean>(false);
    const [createError, setCreateError] = useState<string>('');

    // Configure state
    const [recordPayment, setRecordPayment] = useState<boolean>(recovered?.recordPayment ?? true);
    const [fallbackDate, setFallbackDate] = useState<string>(recovered?.fallbackDate || '');
    const [reviewState, setReviewState] = useState<{ key: string; result: MarketplaceImportPreviewResult } | null>(null);
    const [reviewLoading, setReviewLoading] = useState<boolean>(false);
    const [reviewError, setReviewError] = useState<string>('');
    const [amountsReviewed, setAmountsReviewed] = useState<boolean>(false);
    const [alreadyImportedOrderNos, setAlreadyImportedOrderNos] = useState<Set<string>>(new Set());

    // Import state
    const [importResult, setImportResult] = useState<MarketplaceImportResult | null>(recovered?.importResult || null);
    const [importError, setImportError] = useState<string>('');
    const [importProgress, setImportProgress] = useState<{ confirmed: number; total: number } | null>(null);
    const [recoveryFailed, setRecoveryFailed] = useState(false);
    useEffect(() => {
        if (!parseResult) return;
        const preserve = () => {
            if (!writeImportRecovery(recoveryKey, { step, shopId, parseResult, localMappings, recordPayment, fallbackDate, importResult } satisfies ImportCheckpoint)) setRecoveryFailed(true);
        };
        preserve();
        window.addEventListener(DRAFT_FLUSH_EVENT, preserve);
        window.addEventListener('pagehide', preserve);
        return () => {
            window.removeEventListener(DRAFT_FLUSH_EVENT, preserve);
            window.removeEventListener('pagehide', preserve);
        };
    }, [recoveryKey, step, shopId, parseResult, localMappings, recordPayment, fallbackDate, importResult]);

    const selectedShop = useMemo<EcommerceConnection | undefined>(
        () => shops.find((s) => s.id === shopId),
        [shops, shopId],
    );

    const platformName = selectedShop?.platform || 'Marketplace';
    const shopSelectRef = useRef<HTMLDivElement>(null);
    const configuredPaymentMode = shopeePaymentMode(platformName, selectedShop?.mappings);
    const recordReceipt = configuredPaymentMode ? configuredPaymentMode === 'DIRECT' : recordPayment;

    const activeShops = useMemo<EcommerceConnection[]>(
        () => shops.filter((s) => s.status === 'Active'),
        [shops],
    );

    const shopOptions = useMemo(
        () => activeShops.map((s) => ({ value: s.id, label: `${s.platform} — ${s.name}` })),
        [activeShops],
    );

    // Inventory item options for the manual fallback dropdown — active items
    // only (mapping a line to an inactive item would be rejected server-side).
    const itemOptions = useMemo(
        () => (skuIndex?.data ?? [])
            .filter((i) => i.isActive)
            .map((i) => ({ value: i.id, label: `${i.sku ? `[${i.sku}] ` : ''}${i.name}` })),
        [skuIndex],
    );

    const resetAll = useCallback(() => {
        setStep('upload');
        setShopId('');
        setFile(null);
        setParseResult(null);
        setParsing(false);
        setParseError('');
        setHeaderReport(null);
        setLocalMappings({});
        setCreatingItems(false);
        setCreateError('');
        setRecordPayment(true);
        setFallbackDate('');
        setReviewState(null);
        setReviewLoading(false);
        setReviewError('');
        setAmountsReviewed(false);
        setAlreadyImportedOrderNos(new Set());
        setImportResult(null);
        setImportError('');
        setImportProgress(null);
    }, []);

    const handleClose = (): void => {
        if (step !== 'done' && parseResult && !window.confirm('Discard this unfinished import and its browser recovery copy?')) return;
        try { localStorage.removeItem(recoveryKey); } catch { /* keep the mounted state */ }
        resetAll();
        onClose();
    };

    // ── SKU → inventory lookups ────────────────────────────────────────────────

    /** Map<normalizedSku, item id> for ACTIVE items. */
    const activeBySku = useMemo<Map<string, { id: string }>>(() => {
        const m = new Map<string, { id: string }>();
        for (const it of skuIndex?.data ?? []) {
            if (!it.isActive) continue;
            const norm = normalizeHeader(it.sku || '');
            if (norm && !m.has(norm)) m.set(norm, { id: it.id });
        }
        return m;
    }, [skuIndex]);

    /** Map<normalizedSku, item name> for INACTIVE items. */
    const inactiveBySku = useMemo<Map<string, { id: string; name: string }>>(() => {
        const m = new Map<string, { id: string; name: string }>();
        for (const it of skuIndex?.data ?? []) {
            if (it.isActive) continue;
            const norm = normalizeHeader(it.sku || '');
            if (norm && !m.has(norm)) m.set(norm, { id: it.id, name: it.name });
        }
        return m;
    }, [skuIndex]);

    /** Complete mappings, including items discovered by an SKU-index refresh.
     *  This matters when an earlier create-all attempt persisted some items but
     *  the modal still had a stale index: the UI and import payload must both
     *  resolve those products to the now-existing inventory rows. */
    const resolvedMappings = useMemo<Record<string, string>>(() => {
        const resolved: Record<string, string> = {};
        const activeIds = new Set((skuIndex?.data ?? []).filter((item) => item.isActive).map((item) => item.id));
        for (const p of parseResult?.uniqueProducts ?? []) {
            if (localMappings[p.key] && activeIds.has(localMappings[p.key])) {
                resolved[p.key] = localMappings[p.key];
                continue;
            }
            const norm = normalizeHeader(inventorySkuFor(p));
            const existing = norm ? activeBySku.get(norm) : undefined;
            if (existing) resolved[p.key] = existing.id;
        }
        return resolved;
    }, [localMappings, parseResult, activeBySku, skuIndex]);

    /** A product's SKU for inventory lookup — same precedence as buildProductKey. */
    const productSku = (p: UniqueProduct): string => inventorySkuFor(p);

    /** How many orders contain a line whose product key matches `key`. */
    const orderCountForKey = useCallback(
        (key: string): number => {
            if (!parseResult) return 0;
            let count = 0;
            for (const order of parseResult.parsedOrders) {
                if (!alreadyImportedOrderNos.has(order.orderNumber) &&
                    order.items.some((it) => buildProductKey(it) === key)) count++;
            }
            return count;
        },
        [parseResult, alreadyImportedOrderNos],
    );

    const relevantProductKeys = useMemo(() => {
        const keys = new Set<string>();
        for (const order of parseResult?.parsedOrders ?? []) {
            if (alreadyImportedOrderNos.has(order.orderNumber)) continue;
            for (const item of order.items) keys.add(buildProductKey(item));
        }
        return keys;
    }, [parseResult, alreadyImportedOrderNos]);

    /** Best price seen for a product (per-unit, after discount) — used when
     *  bulk-creating a new inventory item. */
    const priceByKey = useMemo<Map<string, number>>(() => {
        const m = new Map<string, number>();
        if (!parseResult) return m;
        for (const order of parseResult.parsedOrders) {
            for (const it of order.items) {
                const key = buildProductKey(it);
                if (!m.has(key) && it.priceAfterDiscount > 0) m.set(key, it.priceAfterDiscount);
            }
        }
        return m;
    }, [parseResult]);

    // Classify every unique product: inactive-blocked vs unmatched (vs auto-mapped).
    const inactiveBlocked = useMemo<InactiveBlocked[]>(() => {
        if (!parseResult) return [];
        const out: InactiveBlocked[] = [];
        for (const p of parseResult.uniqueProducts) {
            if (!relevantProductKeys.has(p.key)) continue;
            const sku = productSku(p);
            const norm = normalizeHeader(sku);
            // Already mapped to an active item → not blocked.
            if (resolvedMappings[p.key]) continue;
            // Active match takes precedence over inactive.
            if (norm && activeBySku.has(norm)) continue;
            if (norm && inactiveBySku.has(norm)) {
                out.push({
                    product: p,
                    sku,
                    itemName: inactiveBySku.get(norm)!.name,
                    orderCount: orderCountForKey(p.key),
                });
            }
        }
        return out;
    }, [parseResult, resolvedMappings, activeBySku, inactiveBySku, orderCountForKey, relevantProductKeys]);

    const inactiveKeys = useMemo<Set<string>>(
        () => new Set(inactiveBlocked.map((b) => b.product.key)),
        [inactiveBlocked],
    );

    /** Products with no mapping, no active match, and not inactive-blocked. */
    const unmatched = useMemo<UniqueProduct[]>(() => {
        if (!parseResult) return [];
        return parseResult.uniqueProducts.filter((p) => {
            if (!relevantProductKeys.has(p.key)) return false;
            if (resolvedMappings[p.key]) return false;
            const norm = normalizeHeader(productSku(p));
            if (norm && activeBySku.has(norm)) return false;
            if (inactiveKeys.has(p.key)) return false;
            return true;
        });
    }, [parseResult, resolvedMappings, activeBySku, inactiveKeys, relevantProductKeys]);

    // Mapping-table filter + per-product order counts (computed once, not per row).
    const [mappingFilter, setMappingFilter] = useState('');
    const orderCountByKey = useMemo<Map<string, number>>(() => {
        const m = new Map<string, number>();
        for (const order of parseResult?.parsedOrders ?? []) {
            for (const key of new Set(order.items.map((it) => buildProductKey(it)))) {
                m.set(key, (m.get(key) ?? 0) + 1);
            }
        }
        return m;
    }, [parseResult]);
    const visibleUnmatched = useMemo<UniqueProduct[]>(() => {
        const q = mappingFilter.trim().toLowerCase();
        if (!q) return unmatched;
        return unmatched.filter((p) =>
            `${productSku(p)} ${p.productName} ${p.variationName}`.toLowerCase().includes(q));
    }, [unmatched, mappingFilter]);

    // ── Step 1: Parse file (with platform detection) ───────────────────────────

    const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
        const f = e.target.files?.[0];
        if (!f) return;
        setFile(f);
        setParseError('');
        setHeaderReport(null);
        setReviewState(null);
        setAlreadyImportedOrderNos(new Set());
        setParsing(true);

        try {
            const shop = shops.find((s) => s.id === shopId);

            // Detect platform from the workbook's first-sheet header row.
            const buf = await f.arrayBuffer();
            const wb = XLSX.read(buf, { type: 'array' });
            const headerRow = (XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 })[0] as string[]) || [];
            const detected = detectPlatformFromHeaders(headerRow, wb.SheetNames[0]);
            if (detected && shop && detected !== shop.platform) {
                setParseError(
                    `This looks like a ${detected} export, but the selected store "${shop.name}" is ${shop.platform}. Upload the matching file.`,
                );
                setParsing(false);
                return;
            }

            const result = await parseShopeeExcel(f, 'Shipped', shop?.platform);

            if (result.parsedOrders.length === 0) {
                setParseError(result.warnings[0] || 'No orders could be parsed from this file.');
                setHeaderReport(result.headerReport);
                setParsing(false);
                return;
            }

            setParseResult(result);
            setHeaderReport(result.headerReport);

            // Seed mappings: saved shop mappings, then SKU auto-match against
            // active inventory items.
            const saved = shop?.itemMappings || {};
            const auto: Record<string, string> = { ...saved };
            for (const p of result.uniqueProducts) {
                if (auto[p.key]) continue;
                const norm = normalizeHeader(inventorySkuFor(p));
                if (norm && activeBySku.has(norm)) {
                    auto[p.key] = activeBySku.get(norm)!.id;
                }
            }
            setLocalMappings(auto);

            setParsing(false);
            setStep('preview');
        } catch (err) {
            setParseError(`Failed to parse file: ${(err as Error).message}`);
            setParsing(false);
        }
    };

    // ── Preview table data ─────────────────────────────────────────────────────

    const previewData = useMemo<PreviewRow[]>(() => {
        if (!parseResult) return [];
        return parseResult.parsedOrders.map((o) => ({
            orderNumber: o.orderNumber,
            buyer: o.buyerUsername || o.recipientName,
            itemCount: o.items.length,
            totalProductAmount: o.totalProductAmount,
            date: o.shipmentDate,
            paymentMethod: o.paymentMethod,
            review: o.returns?.length ? `Return: ${o.returns.map((r) => `${r.sku || r.description}${r.quantity > 0 ? ` ×${r.quantity}` : ''}`).join(', ')}` : '',
        }));
    }, [parseResult]);

    const previewColumns = [
        { key: 'orderNumber', label: 'Order #', sortable: true },
        { key: 'buyer', label: 'Buyer', sortable: true },
        { key: 'itemCount', label: 'Items', align: 'right' as const },
        { key: 'totalProductAmount', label: 'Amount', align: 'right' as const, render: (val: unknown) => formatIDR(val as number) },
        { key: 'date', label: 'Date', sortable: true },
        { key: 'paymentMethod', label: 'Payment' },
        { key: 'review', label: 'Review' },
    ];

    const mappedCount = useMemo<number>(() => {
        if (!parseResult) return 0;
        return parseResult.uniqueProducts.filter((p) => relevantProductKeys.has(p.key) && Boolean(resolvedMappings[p.key])).length;
    }, [parseResult, resolvedMappings, relevantProductKeys]);

    // A mapped product leaves the "needs mapping" table, taking the picker that
    // had focus with it. Send focus to the picker now in that row (the next
    // product), or to the footer action when none are left, so keyboard users
    // aren't dropped back at the top of the dialog.
    const mappingSectionRef = useRef<HTMLDivElement>(null);
    const refocusMappingRow = useRef<number | null>(null);
    const focusPrimaryWhenReady = useRef(false);
    const handleMappingChange = (productKey: string, inventoryItemId: string, rowIndex?: number): void => {
        refocusMappingRow.current = rowIndex ?? null;
        setLocalMappings((prev) => ({ ...prev, [productKey]: inventoryItemId }));
    };
    useEffect(() => {
        const row = refocusMappingRow.current;
        refocusMappingRow.current = null;
        const section = mappingSectionRef.current;
        if (row === null || !section) return;
        const active = document.activeElement;
        if (active && active !== document.body && active.isConnected) return;
        const pickers = section.querySelectorAll<HTMLElement>('[data-mapping-picker] [role="combobox"]');
        const primary = section.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('[data-import-primary]:not(:disabled)');
        const target = pickers[Math.min(row, pickers.length - 1)] ?? primary ?? section;
        // Next is usually still disabled while the orders are re-checked; wait on the section.
        focusPrimaryWhenReady.current = target === section;
        target.focus();
    }, [localMappings]);

    const ordersWithReturns = useMemo(
        () => parseResult?.parsedOrders.filter((order) => (order.returns?.length ?? 0) > 0) ?? [],
        [parseResult],
    );

    const ordersMissingAllDates = useMemo(
        () => parseResult?.parsedOrders.filter((order) => !order.shipmentDate).length ?? 0,
        [parseResult],
    );

    const previewRequest = useMemo<(MarketplaceImportPreviewPayload & { connectionId: string }) | null>(() => {
        if (!parseResult || !selectedShop) return null;
        return {
            connectionId: selectedShop.id,
            options: { customerId: selectedShop.customer, recordPayment: recordReceipt },
            orders: parseResult.parsedOrders.map((order) => {
                const sourceDate = order.shipmentDate;
                return {
                    orderNo: order.orderNumber,
                    issueDate: sourceDate || fallbackDate || businessToday(),
                    shipmentDate: sourceDate || fallbackDate || undefined,
                    orderStatus: order.orderStatus,
                    returns: order.returns ?? [],
                    shippingAddress: [order.shippingAddress, order.city, order.province].filter(Boolean).join(', '),
                    shippingCarrier: order.shippingCarrier || '',
                    trackingNumber: order.trackingNumber || '',
                    sourceTotal: order.sourceTotal,
                    missingDate: !sourceDate && !fallbackDate,
                    lines: order.items.map((item) => ({
                        itemId: resolvedMappings[buildProductKey(item)] ?? '',
                        description: item.variationName
                            ? `${item.productName} - ${item.variationName}`
                            : item.productName,
                        sku: inventorySkuFor(item),
                        quantity: item.quantity,
                        unitPrice: item.priceAfterDiscount,
                        sourceLineAmount: item.sourceLineAmount,
                    })),
                };
            }),
        };
    }, [parseResult, shopId, selectedShop?.customer, recordReceipt, fallbackDate, resolvedMappings]);

    const reviewKey = useMemo(() => previewRequest ? JSON.stringify(previewRequest) : '', [previewRequest]);
    const currentReview = reviewState?.key === reviewKey ? reviewState.result : null;

    useEffect(() => {
        if (!isOpen || scheduleDenied || (step !== 'mapping' && step !== 'configure') || !previewRequest) return;
        if (reviewState?.key === reviewKey) return;
        let active = true;
        setReviewState(null);
        setReviewLoading(true);
        setReviewError('');
        setAmountsReviewed(false);
        void previewMarketplaceBatches(previewRequest, previewOrders, () => active)
            .then((result) => {
                if (!active) return;
                setReviewLoading(false);
                setAlreadyImportedOrderNos(new Set(result.orders
                    .filter((order) => order.status === 'already_imported' || order.status === 'logistics_update')
                    .map((order) => order.orderNo)));
                setReviewState({ key: reviewKey, result });
            })
            .catch((error: Error) => {
                if (!active) return;
                setReviewLoading(false);
                setReviewError(error.message);
            });
        return () => { active = false; };
    }, [isOpen, scheduleDenied, step, previewRequest, previewOrders, reviewKey, reviewState]);

    // ── Step 2: Bulk-create all unmatched products as inventory items ──────────

    const handleCreateAll = async (): Promise<void> => {
        if (unmatched.length === 0) return;
        setCreatingItems(true);
        setCreateError('');
        const created: Record<string, string> = {};
        const failures = new Map<string, string>();
        // Include inventory rows that may have been created by an earlier,
        // partially successful attempt. React Query can otherwise keep the
        // modal's 30-second SKU index stale and make us POST the same SKU again.
        const existingBySku = new Map<string, string>();
        const indexItems = (items: Array<{ id: string; sku: string; isActive: boolean }>): void => {
            for (const item of items) {
                if (!item.isActive) continue;
                const key = normalizeHeader(item.sku || '');
                if (key && !existingBySku.has(key)) existingBySku.set(key, item.id);
            }
        };
        indexItems(skuIndex?.data ?? []);
        try {
            try {
                const fresh = await refetchItems();
                indexItems(fresh.data?.data ?? []);
            } catch {
                // Creation can still proceed; the final refresh below performs
                // the same duplicate-recovery reconciliation.
            }

            for (const p of unmatched) {
                const sku = productSku(p);
                const skuKey = normalizeHeader(sku);
                if (skuKey && existingBySku.has(skuKey)) {
                    created[p.key] = existingBySku.get(skuKey)!;
                    continue;
                }
                const name = p.variationName
                    ? `${p.productName} - ${p.variationName}`
                    : p.productName;
                let res: unknown;
                try {
                    res = await createItem.mutateAsync({
                        sku,
                        name,
                        type: 'PRODUCT',
                        unit: 'PCS',
                        sellingPrice: priceByKey.get(p.key) ?? 0,
                        costPrice: 0,
                        openingStock: 0,
                        isActive: true,
                    });
                } catch (itemErr) {
                    if ((itemErr as { code?: string }).code === 'ACCESS_SCHEDULE_DENIED') {
                        setCreateError('Access hours ended. Created item mappings are preserved; resume the remaining items during allowed hours.');
                        break;
                    }
                    // Keep going — one bad product shouldn't block the other 150.
                    failures.set(p.key, `${sku || p.productName}: ${(itemErr as Error).message}`);
                    continue;
                }
                const newId = (res as { id?: string } | undefined)?.id;
                if (newId) {
                    created[p.key] = newId;
                    if (skuKey) existingBySku.set(skuKey, newId);
                } else {
                    failures.set(p.key, `${sku || p.productName}: item was created without an ID`);
                }
            }

            // A duplicate can still win a race between the preflight refresh
            // and POST. Refresh once more and treat that existing active item as
            // the successful mapping instead of leaving the wizard stuck.
            try {
                const fresh = await refetchItems();
                indexItems(fresh.data?.data ?? []);
                for (const p of unmatched) {
                    if (created[p.key]) continue;
                    const skuKey = normalizeHeader(productSku(p));
                    const existingId = skuKey ? existingBySku.get(skuKey) : undefined;
                    if (existingId) {
                        created[p.key] = existingId;
                        failures.delete(p.key);
                    }
                }
            } catch {
                // Keep the original per-item error; the user can retry safely.
            }

            const failureMessages = Array.from(failures.values());
            if (failureMessages.length > 0) {
                setCreateError(
                    `Could not create ${failureMessages.length} item(s) — map them to an existing item instead. ` +
                    failureMessages.slice(0, 3).join('; ') +
                    (failureMessages.length > 3 ? ` (+${failureMessages.length - 3} more)` : ''),
                );
            }
        } catch (err) {
            setCreateError(`Failed to create items: ${(err as Error).message}`);
        } finally {
            // Preserve whatever was created before the failure — never discard
            // partial progress, otherwise a mid-batch error would orphan the
            // items already persisted server-side.
            if (Object.keys(created).length > 0) setLocalMappings((prev) => ({ ...prev, ...created }));
            setCreatingItems(false);
        }
    };

    // ── Step 4: Build payload + POST to the backend ────────────────────────────

    const handleImport = async (): Promise<void> => {
        if (!previewRequest || !currentReview || currentReview.create + currentReview.logisticsUpdates === 0 ||
            currentReview.setupErrors.length > 0 ||
            (currentReview.amountDifferences > 0 && !amountsReviewed)) return;

        setImportError('');
        setImportProgress(null);
        setStep('importing');

        try {
            // Recheck immediately before posting. Another user may have imported
            // an order or changed an item while this review was open.
            const freshReview = await previewMarketplaceBatches(previewRequest, previewOrders);
            if (JSON.stringify(freshReview) !== JSON.stringify(currentReview)) {
                setReviewState({ key: reviewKey, result: freshReview });
                setAmountsReviewed(false);
                setReviewError('The review changed while it was open. Check the updated counts and amounts before importing.');
                setStep('configure');
                return;
            }

            const orders = previewRequest.orders
                .filter((_, index) => freshReview.orders[index]?.status !== 'blocked')
                .map(({ sourceTotal: _sourceTotal, missingDate: _missingDate, ...order }) => order);

            // Save mappings for later imports. Failure to save this convenience
            // setting does not affect the orders already validated below.
            void updateConnection
                .mutateAsync({ id: previewRequest.connectionId, itemMappings: resolvedMappings })
                .catch((error) => console.error('Failed to persist item mappings', error));

            const res = await importMarketplaceBatches({
                connectionId: previewRequest.connectionId,
                orders,
                options: previewRequest.options,
                expectedReviewContext: freshReview.reviewContext,
            }, importMutation.mutateAsync, (confirmed, total) => setImportProgress({ confirmed, total }));

            setImportResult({
                ...res,
                failed: [...res.failed, ...freshReview.orders
                    .filter((order) => order.status === 'blocked')
                    .map((order) => ({ orderNo: order.orderNo, reason: order.reason || 'Blocked by pre-import review' }))],
            });
            setStep('done');
        } catch (err) {
            if (err instanceof MarketplaceBatchError) {
                setReviewState(null);
                setAmountsReviewed(false);
                setImportError(`Responses received for ${err.confirmed} of ${err.total} orders. The last request may have partially completed: ${err.message} Recheck the updated review before retrying; existing orders will be checked for duplicates and missing logistics details.`);
            } else {
                setImportError((err as Error).message || 'Import failed.');
            }
            setStep('configure');
        }
    };

    // ── Render steps ──────────────────────────────────────────────────────────

    const renderUpload = (): React.ReactElement => (
        <div className="flex flex-col gap-4">
            <div>
                <label className="form-label">Shop Connection</label>
                <SearchableSelect
                    options={shopOptions}
                    value={shopId}
                    onChange={setShopId}
                    placeholder="Select shop..."
                    focusable
                    ariaLabel="Shop connection"
                    triggerRef={shopSelectRef}
                />
                {selectedShop && (
                    <div className="mt-2 text-xs text-neutral-500">
                        Customer: <strong>{selectedShop.customerName || selectedShop.customer}</strong>
                        {' | '}Filter: <strong>Shipped orders; cancelled orders skipped and returns held for review</strong>
                    </div>
                )}
            </div>

            {shopId && (
                <div>
                    <label className="form-label">Excel File (.xlsx)</label>
                    <div className="border-2 border-dashed border-neutral-300 rounded-lg p-6 text-center">
                        <Upload size={32} className="mx-auto mb-2 text-neutral-400" />
                        <p className="text-sm text-neutral-500 mb-3">
                            {file ? file.name : `Select ${platformName} order export file`}
                        </p>
                        <label className="inline-block">
                            <input
                                type="file"
                                accept=".xlsx,.xls"
                                className="hidden"
                                onChange={handleFileSelect}
                                disabled={parsing}
                            />
                            <span className="inline-flex items-center gap-1 px-4 py-2 bg-primary-500 text-white text-sm rounded-md cursor-pointer hover:bg-primary-600">
                                {parsing ? <><Loader size={14} className="animate-spin" /> Parsing...</> : 'Select File'}
                            </span>
                        </label>
                    </div>
                    {parseError && (
                        <div className="mt-2 p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
                            <div className="flex gap-2">
                                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                                <div className="flex-1">
                                    <div className="font-medium">{parseError}</div>
                                    {headerReport && headerReport.missingRequired.length > 0 && (
                                        <div className="mt-3 space-y-2 text-xs">
                                            <div>
                                                <div className="font-semibold text-red-800">Missing required columns:</div>
                                                <ul className="list-disc list-inside mt-1">
                                                    {headerReport.missingRequired.map((m) => (
                                                        <li key={m.internalKey}>
                                                            <strong>{m.expected[0]}</strong>
                                                            {m.expected.length > 1 && (
                                                                <span className="text-red-600"> (or: {m.expected.slice(1).join(', ')})</span>
                                                            )}
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                            {headerReport.actualHeaders.length > 0 && (
                                                <details className="mt-2">
                                                    <summary className="cursor-pointer text-red-800 font-semibold">
                                                        Headers found in file ({headerReport.actualHeaders.length})
                                                    </summary>
                                                    <div className="mt-1 p-2 bg-white border border-red-100 rounded text-red-700 font-mono text-[11px] leading-relaxed break-words">
                                                        {headerReport.actualHeaders.join(' · ')}
                                                    </div>
                                                </details>
                                            )}
                                            <div className="text-red-600 italic">
                                                If {platformName}&rsquo;s export format has changed, please report the new column names so they can be added to the parser.
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );

    const renderPreview = (): React.ReactElement => (
        <div className="flex flex-col gap-4">
            {/* Stats */}
            <div className="grid grid-cols-4 gap-3">
                {[
                    { label: 'Total Rows', value: parseResult!.stats.totalRows.toLocaleString() },
                    { label: 'Orders', value: parseResult!.stats.totalOrders.toLocaleString() },
                    { label: 'Skipped', value: parseResult!.stats.skippedRows.toLocaleString() },
                    { label: 'Total Amount', value: formatIDR(parseResult!.stats.totalAmount) },
                ].map((s) => (
                    <div key={s.label} className="bg-neutral-50 rounded-md p-3 text-center">
                        <div className="text-xs text-neutral-500">{s.label}</div>
                        <div className="text-sm font-semibold mt-1">{s.value}</div>
                    </div>
                ))}
            </div>

            {/* Header format drift notice */}
            {headerReport && (headerReport.missingOptional.length > 0 || headerReport.unknownHeaders.length > 0) && (
                <details className="p-3 bg-blue-50 border border-blue-200 rounded-md text-sm text-blue-800">
                    <summary className="cursor-pointer font-medium">
                        File format notes
                        {headerReport.missingOptional.length > 0 && ` · ${headerReport.missingOptional.length} optional column(s) missing`}
                        {headerReport.unknownHeaders.length > 0 && ` · ${headerReport.unknownHeaders.length} unknown column(s)`}
                    </summary>
                    <div className="mt-2 space-y-2 text-xs">
                        {headerReport.missingOptional.length > 0 && (
                            <div>
                                <div className="font-semibold">Optional columns not found (fields will be blank):</div>
                                <div className="mt-1 text-blue-700">
                                    {headerReport.missingOptional.map((m) => m.expected[0]).join(', ')}
                                </div>
                            </div>
                        )}
                        {headerReport.unknownHeaders.length > 0 && (
                            <div>
                                <div className="font-semibold">Columns in file that were not recognised:</div>
                                <div className="mt-1 text-blue-700 font-mono text-[11px] break-words">
                                    {headerReport.unknownHeaders.join(' · ')}
                                </div>
                                <div className="mt-1 italic text-blue-600">
                                    These are ignored. If any contain data you need, report them so the parser can be updated.
                                </div>
                            </div>
                        )}
                    </div>
                </details>
            )}

            {/* Row-level warnings */}
            {parseResult!.warnings.length > 0 && (
                <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-md text-sm text-yellow-800">
                    <strong>{parseResult!.warnings.length} warning(s):</strong>
                    <ul className="mt-1 list-disc list-inside">
                        {parseResult!.warnings.slice(0, 5).map((w, i) => <li key={i}>{w}</li>)}
                        {parseResult!.warnings.length > 5 && <li>...and {parseResult!.warnings.length - 5} more</li>}
                    </ul>
                </div>
            )}

            {/* Preview table */}
            <div style={{ maxHeight: 350 }}>
                <Table columns={previewColumns} data={previewData as unknown as Record<string, unknown>[]} maxHeight={350} />
            </div>
        </div>
    );

    const renderMapping = (): React.ReactElement => (
        <div ref={mappingSectionRef} tabIndex={-1} className="flex flex-col gap-4 outline-none">
            <div className="flex items-center justify-between">
                <div className="text-sm text-neutral-600">
                    <strong>{mappedCount}</strong> of <strong>{relevantProductKeys.size}</strong> products in new orders matched by SKU
                </div>
            </div>

            {reviewLoading && <p className="text-xs text-neutral-500">Checking which orders were imported before...</p>}
            {currentReview && currentReview.alreadyImported > 0 && (
                <p className="text-xs text-neutral-600">
                    {currentReview.alreadyImported} already imported order{currentReview.alreadyImported > 1 ? 's' : ''} do not need product mapping.
                </p>
            )}
            {currentReview && currentReview.logisticsUpdates > 0 && (
                <p className="text-xs text-neutral-600">
                    {currentReview.logisticsUpdates} existing invoice{currentReview.logisticsUpdates > 1 ? 's' : ''} can receive missing logistics details without product mapping or accounting changes.
                </p>
            )}
            {reviewError && <p className="text-xs text-red-700">Could not check existing orders: {reviewError}</p>}

            <div className="text-xs text-neutral-500">
                Products are matched to your inventory by SKU. Create any that are new, then continue.
                Every order line must point to a real inventory item.
            </div>

            {/* Unmatched products → create-all */}
            {unmatched.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md">
                    <div className="flex items-center justify-between gap-3 mb-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-amber-800">
                            <AlertTriangle size={14} />
                            {unmatched.length} new product{unmatched.length > 1 ? 's' : ''} not in inventory
                        </div>
                        <Button
                            text={creatingItems ? 'Creating...' : `Create all ${unmatched.length} new items`}
                            variant="primary"
                            icon={creatingItems ? <Loader size={14} className="animate-spin" /> : undefined}
                            onClick={() => void handleCreateAll()}
                            disabled={creatingItems || reviewLoading || !currentReview}
                        />
                    </div>
                    {unmatched.length > 8 && (
                        <div className="relative mb-2">
                            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                            <input
                                value={mappingFilter}
                                onChange={(e) => setMappingFilter(e.target.value)}
                                placeholder={`Filter ${unmatched.length} products by name or SKU…`}
                                className="w-full h-9 pl-8 pr-3 rounded-md border border-amber-200 bg-white text-sm focus:border-primary-500 focus:outline-none"
                            />
                        </div>
                    )}
                    <div className="max-h-[max(220px,calc(90vh-400px))] overflow-y-auto rounded border border-amber-100 bg-white">
                        <table className="w-full table-fixed text-sm">
                            <thead className="sticky top-0 z-[1] bg-amber-100/90 text-left text-xs font-semibold text-amber-900">
                                <tr>
                                    <th className="py-2 px-3 w-[130px]">SKU</th>
                                    <th className="py-2 px-3">Product</th>
                                    <th className="py-2 px-3 w-[70px] text-right">Orders</th>
                                    <th className="py-2 px-3 w-[38%]">Map to existing item (optional)</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleUnmatched.map((p, rowIndex) => (
                                    <tr key={p.key} className="border-t border-amber-100 align-middle hover:bg-amber-50/60">
                                        <td className="py-1.5 px-3 font-mono text-xs text-amber-700 whitespace-nowrap">{productSku(p) || '—'}</td>
                                        <td className="py-1.5 px-3 text-neutral-800" title={p.key}>
                                            {p.productName}
                                            {p.variationName && <span className="text-neutral-500"> · {p.variationName}</span>}
                                        </td>
                                        <td className="py-1.5 px-3 text-right tabular-nums text-neutral-600">{orderCountByKey.get(p.key) ?? 0}</td>
                                        <td className="py-1.5 px-3" data-mapping-picker>
                                            {/* Manual fallback: map to an existing item instead of creating. */}
                                            <SearchableSelect
                                                portal
                                                focusable
                                                ariaLabel={`Map ${productSku(p) || p.productName} to an existing item`}
                                                className="!mb-0"
                                                options={itemOptions}
                                                value={localMappings[p.key] || ''}
                                                onChange={(val: string) => handleMappingChange(p.key, val, rowIndex)}
                                                placeholder="Create as new item"
                                            />
                                        </td>
                                    </tr>
                                ))}
                                {visibleUnmatched.length === 0 && (
                                    <tr><td colSpan={4} className="py-4 text-center text-sm text-neutral-500 italic">No products match &ldquo;{mappingFilter}&rdquo;</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                    {createError && (
                        <div className="mt-2 text-xs text-red-700">{createError}</div>
                    )}
                </div>
            )}

            {/* Inactive-blocked products → read-only, will be skipped */}
            {inactiveBlocked.length > 0 && (
                <div className="p-3 bg-neutral-100 border border-neutral-300 rounded-md">
                    <div className="flex items-center gap-2 text-sm font-semibold text-neutral-700 mb-2">
                        <PackageX size={14} />
                        Will be skipped — inactive product{inactiveBlocked.length > 1 ? 's' : ''}
                    </div>
                    <ul className="space-y-1 text-xs text-neutral-600">
                        {inactiveBlocked.map((b) => (
                            <li key={b.product.key}>
                                {b.sku && <span className="font-mono">[{b.sku}]</span>} {b.product.productName}
                                {b.product.variationName ? ` - ${b.product.variationName}` : ''}
                                {' — '}
                                <span className="text-neutral-500">
                                    matches inactive item &ldquo;{b.itemName}&rdquo;, affects {b.orderCount} order{b.orderCount > 1 ? 's' : ''}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <p className="mt-2 text-[11px] text-neutral-500 italic">
                        These orders will be sent but rejected by the server. Reactivate the item in Inventory to import them.
                    </p>
                </div>
            )}

            {unmatched.length === 0 && inactiveBlocked.length === 0 && (
                <div className="flex items-center gap-2 p-3 bg-green-50 border border-green-200 rounded-md text-sm text-green-700">
                    <CheckCircle size={16} />
                    All products are matched to inventory items.
                </div>
            )}
        </div>
    );

    const renderConfigure = (): React.ReactElement => (
        <div className="flex flex-col gap-4">
            <fieldset className="m-0 p-0 border-0">
                <legend className="form-label">Payment on import</legend>
                {configuredPaymentMode ? (
                    <p className="m-0 text-sm text-neutral-600">
                        {configuredPaymentMode === 'DIRECT'
                            ? `${PAYMENT_CHOICES.receipt.label}: ${PAYMENT_CHOICES.receipt.detail(platformName)} Enter marketplace fees later in a payment journal. (Set by this shop's payment mode.)`
                            : `${PAYMENT_CHOICES.open.label}: ${PAYMENT_CHOICES.open.detail(platformName)} (Set by this shop's payment mode.)`}
                    </p>
                ) : <div className="flex flex-col gap-2">
                    {[
                        { v: true, choice: PAYMENT_CHOICES.receipt },
                        { v: false, choice: PAYMENT_CHOICES.open },
                    ].map(({ v, choice }) => (
                        <label key={String(v)} className="flex items-start gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="recordPayment"
                                className="mt-1"
                                checked={recordPayment === v}
                                onChange={() => setRecordPayment(v)}
                            />
                            <span className="text-sm">
                                <span className="font-semibold text-neutral-800">{choice.label}</span>
                                <span className="block text-neutral-600">{choice.detail(platformName)}</span>
                            </span>
                        </label>
                    ))}
                </div>}
                <div className="mt-1 text-xs text-neutral-500">
                    A receipt here is not a bank payout: the payout is matched to the clearing account separately.
                </div>
            </fieldset>

            <div>
                <label className="form-label">Invoice and stock date: shipment date</label>
                <p className="text-sm text-neutral-600">Revenue, COGS and stock use the shipment date. For shipped or completed Shopee orders, the shipping-arranged date is used when no dispatch date is available. The receipt goes to the marketplace clearing account; payout is reconciled separately. Import the full order export regularly, including orders still in transit.</p>
            </div>

            {ordersMissingAllDates > 0 && (
                <div>
                    <label className="form-label" htmlFor="marketplace-import-fallback-date">
                        Date for {ordersMissingAllDates} order{ordersMissingAllDates > 1 ? 's' : ''} with no shipment date in the file
                    </label>
                    <input
                        id="marketplace-import-fallback-date"
                        type="date"
                        className="w-full h-10 px-3 rounded-md border border-neutral-300 bg-white text-sm"
                        value={fallbackDate}
                        onChange={(event) => setFallbackDate(event.target.value)}
                    />
                    <p className="mt-1 text-xs text-neutral-500">Enter the actual dispatch date. Split orders shipped on different dates into separate imports. Do not use the completion date.</p>
                </div>
            )}

            {/* Server-backed review uses the same tax calculation as posting. */}
            <div className="bg-neutral-50 rounded-lg p-4 mt-2">
                <h4 className="text-sm font-semibold mb-3">Pre-import review</h4>
                {reviewLoading || !currentReview ? (
                    <p className="flex items-center gap-2 text-sm text-neutral-600">
                        {reviewLoading && <Loader size={14} className="animate-spin" />}
                        {reviewLoading ? 'Checking orders and invoice amounts...' : 'Review unavailable.'}
                    </p>
                ) : (
                    <>
                        <div className="grid grid-cols-4 gap-2 text-center text-sm">
                            <div><div className="text-neutral-500">New</div><strong>{currentReview.create}</strong></div>
                            <div><div className="text-neutral-500">Logistics updates</div><strong>{currentReview.logisticsUpdates}</strong></div>
                            <div><div className="text-neutral-500">Already imported</div><strong>{currentReview.alreadyImported}</strong></div>
                            <div><div className="text-neutral-500">Blocked</div><strong>{currentReview.blocked}</strong></div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 mt-3 border-t border-neutral-200 pt-3 text-sm">
                            <span className="text-neutral-500">Export product total for new orders</span>
                            <span className="text-right">{formatIDR(currentReview.sourceTotal)}</span>
                            <span className="text-neutral-500">PPN on new invoices</span>
                            <span className="text-right">{formatIDR(currentReview.taxAmount)}</span>
                            <span className="text-neutral-500">Expected invoice total</span>
                            <strong className="text-right">{formatIDR(currentReview.invoiceTotal)}</strong>
                        </div>
                        <p className="mt-2 text-xs text-neutral-500">This is a pre-check; accounting-period rules and changes made by another user can still prevent posting.</p>
                    </>
                )}
            </div>

            {currentReview && currentReview.setupErrors.length > 0 && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
                    <strong>Shop setup needs attention</strong>
                    <ul className="mt-1 list-disc list-inside">
                        {currentReview.setupErrors.map((error) => <li key={error}>{error}</li>)}
                    </ul>
                </div>
            )}

            {currentReview && currentReview.blocked > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-sm text-amber-800">
                    <strong>{currentReview.blocked} order{currentReview.blocked > 1 ? 's' : ''} will not be sent</strong>
                    <ul className="mt-2 max-h-36 overflow-y-auto space-y-1 text-xs">
                        {currentReview.orders.filter((order) => order.status === 'blocked').map((order, index) => (
                            <li key={`${order.orderNo}-${index}`}>{order.orderNo}: {order.reason}</li>
                        ))}
                    </ul>
                </div>
            )}

            {ordersWithReturns.length > 0 && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-md text-sm text-blue-900">
                    <strong>{ordersWithReturns.length} order{ordersWithReturns.length > 1 ? 's have' : ' has'} a Shopee return</strong>
                    <p className="mt-1 text-xs">The shipped sale is imported in full, and the returned items are noted on the invoice. When the goods arrive, record a sales return from that invoice. Settlement matches Shopee&apos;s refund to its credit note.</p>
                    <ul className="mt-2 max-h-36 overflow-y-auto space-y-1 text-xs">
                        {ordersWithReturns.map((order) => (
                            <li key={order.orderNumber}><span className="font-mono">{order.orderNumber}</span>: {order.returns!.map((r) => `${r.sku || r.description}${r.quantity > 0 ? ` ×${r.quantity}` : ''}${r.status ? ` (${r.status})` : ''}`).join('; ')}</li>
                        ))}
                    </ul>
                </div>
            )}

            {currentReview && currentReview.amountDifferences > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-sm text-amber-800">
                    <strong>{currentReview.amountDifferences} order{currentReview.amountDifferences > 1 ? 's' : ''} differ from the export total</strong>
                    <p className="mt-1 text-xs">Invoice amounts include the configured tax treatment and are calculated from unit prices and quantities.</p>
                    <ul className="mt-2 max-h-36 overflow-y-auto space-y-1 text-xs">
                        {currentReview.orders.filter((order) => order.status === 'create' && order.difference !== 0).map((order, index) => (
                            <li key={`${order.orderNo}-${index}`}>
                                {order.orderNo}: products {formatIDR(order.sourceTotal)}, PPN {formatIDR(order.taxAmount ?? 0)}, invoice {formatIDR(order.invoiceTotal ?? 0)}
                            </li>
                        ))}
                    </ul>
                    <label className="flex items-center gap-2 mt-3 text-xs cursor-pointer">
                        <input type="checkbox" checked={amountsReviewed} onChange={(event) => setAmountsReviewed(event.target.checked)} />
                        I reviewed these amount differences.
                    </label>
                </div>
            )}



            {(reviewError || importError) && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700">
                    <div className="flex items-center gap-2 font-semibold">
                        <AlertTriangle size={14} /> {importError ? 'Import failed' : 'Review needs attention'}
                    </div>
                    <div className="mt-1 text-xs">{importError || reviewError}</div>
                </div>
            )}
        </div>
    );

    const renderImporting = (): React.ReactElement => (
        <div className="flex flex-col items-center justify-center py-12 gap-4">
            <Loader size={40} className="animate-spin text-primary-500" />
            <p className="text-sm text-neutral-600">{importProgress
                ? `Server responses received for ${importProgress.confirmed.toLocaleString()} of ${importProgress.total.toLocaleString()} orders.`
                : 'Rechecking orders before import...'}</p>
            <p className="text-xs text-neutral-400">Do not close this window.</p>
        </div>
    );

    const renderDone = (): React.ReactElement => (
        <div className="flex flex-col items-center justify-center py-8 gap-4 w-full">
            <CheckCircle size={48} className="text-green-500" />
            <h3 className="text-lg font-semibold">Import Complete</h3>
            {importResult && (
                <>
                    <div className="grid grid-cols-4 gap-4 w-full">
                        <div className="bg-green-50 border border-green-200 rounded-md p-3 text-center">
                            <div className="text-xs text-green-700">Created</div>
                            <div className="text-lg font-semibold text-green-800">{importResult.created.toLocaleString()}</div>
                        </div>
                        <div className="bg-blue-50 border border-blue-200 rounded-md p-3 text-center">
                            <div className="text-xs text-blue-700">Logistics updated</div>
                            <div className="text-lg font-semibold text-blue-800">{(importResult.logisticsUpdated ?? 0).toLocaleString()}</div>
                        </div>
                        <div className="bg-neutral-50 border border-neutral-200 rounded-md p-3 text-center">
                            <div className="text-xs text-neutral-500">Skipped</div>
                            <div className="text-lg font-semibold text-neutral-700">{importResult.skipped.toLocaleString()}</div>
                            <div className="text-[10px] text-neutral-400">already imported</div>
                        </div>
                        <div className={`rounded-md p-3 text-center border ${importResult.failed.length > 0 ? 'bg-red-50 border-red-200' : 'bg-neutral-50 border-neutral-200'}`}>
                            <div className={`text-xs ${importResult.failed.length > 0 ? 'text-red-700' : 'text-neutral-500'}`}>Failed</div>
                            <div className={`text-lg font-semibold ${importResult.failed.length > 0 ? 'text-red-800' : 'text-neutral-700'}`}>
                                {importResult.failed.length.toLocaleString()}
                            </div>
                        </div>
                    </div>

                    {(importResult.returnsToRecord?.length ?? 0) > 0 && (
                        <div className="w-full p-3 bg-blue-50 border border-blue-200 rounded-md text-sm text-blue-900">
                            <div className="font-semibold mb-1">
                                {importResult.returnsToRecord!.length} imported order{importResult.returnsToRecord!.length > 1 ? 's have' : ' has'} a Shopee return to record
                            </div>
                            <p className="text-xs mb-2">When the goods arrive, open the invoice and record a sales return for these items, then its refund credit note. Shopee&apos;s settlement refund is matched to that credit note.</p>
                            <div className="max-h-48 overflow-y-auto">
                                <ul className="space-y-1 text-xs">
                                    {importResult.returnsToRecord!.map((r) => (
                                        <li key={r.orderNo} className="grid grid-cols-[auto_auto_1fr] gap-3 py-1 border-b border-blue-100 last:border-0">
                                            <span className="font-mono font-medium">{r.orderNo}</span>
                                            <span className="font-mono">{r.invoiceNumber}</span>
                                            <span>{r.items}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    )}

                    {importResult.failed.length > 0 && (
                        <div className="w-full p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
                            <div className="flex items-center gap-2 font-semibold mb-2">
                                <XCircle size={14} />
                                {importResult.failed.length} order{importResult.failed.length > 1 ? 's' : ''} did not upload
                            </div>
                            <div className="max-h-48 overflow-y-auto">
                                <ul className="space-y-1 text-xs">
                                    {importResult.failed.map((f) => (
                                        <li key={f.orderNo} className="grid grid-cols-2 gap-2 py-1 border-b border-red-100 last:border-0">
                                            <span className="font-mono font-medium">{f.orderNo}</span>
                                            <span className="text-red-700">{f.reason}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );

    const stepIndex = STEPS.indexOf(step);
    const stepTitles: Record<WizardStep, string> = {
        upload: 'Upload File',
        preview: 'Preview Data',
        mapping: 'Item Mapping',
        configure: 'Configure',
        importing: 'Importing...',
        done: 'Complete',
    };

    // Confirm is blocked while any product is unmatched (must be created/mapped).
    // Inactive-blocked products do NOT block — their orders are excluded server-side.
    const confirmBlocked = unmatched.length > 0 || reviewLoading || !currentReview;
    useEffect(() => {
        if (confirmBlocked || !focusPrimaryWhenReady.current) return;
        focusPrimaryWhenReady.current = false;
        const section = mappingSectionRef.current;
        if (!section || document.activeElement !== section) return; // the user has moved on
        section.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('[data-import-primary]:not(:disabled)')?.focus();
    }, [confirmBlocked]);

    const canGoNext = (): boolean => {
        if (step === 'upload') return false; // handled by file select
        if (step === 'preview') return true;
        if (step === 'mapping') return unmatched.length === 0 && Boolean(currentReview) && !reviewLoading;
        if (step === 'configure') return true;
        return false;
    };

    const handleNext = (): void => {
        const idx = STEPS.indexOf(step);
        if (step === 'configure') {
            void handleImport();
        } else if (idx < STEPS.length - 1) {
            setStep(STEPS[idx + 1]);
        }
    };

    const handleBack = (): void => {
        const idx = STEPS.indexOf(step);
        if (idx > 0) setStep(STEPS[idx - 1]);
    };

    const footer = step === 'importing' ? undefined : (
        // Wraps on narrow screens: the totals take their own line and the
        // primary action stays inside the dialog instead of being pushed off.
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div>
                {stepIndex > 0 && stepIndex < 4 && (
                    <Button text="Back" variant="tertiary" icon={<ArrowLeft size={14} />} onClick={handleBack} />
                )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 min-w-0 ml-auto">
                {step === 'configure' && currentReview && !reviewLoading && (
                    <p className="m-0 min-w-0 text-sm text-neutral-600 text-right" data-testid="import-footer-summary">
                        {currentReview.create.toLocaleString()} new · {currentReview.blocked.toLocaleString()} blocked
                        {' · '}Expected total <strong className="text-neutral-900">{formatIDR(currentReview.invoiceTotal)}</strong>
                    </p>
                )}
                <div className="flex min-w-0 max-w-full justify-end gap-2">
                    {step === 'done' ? (
                        <Button text="Close" variant="primary" onClick={handleClose} />
                    ) : step === 'configure' ? (
                        <Button
                            text={reviewLoading ? 'Checking orders...' :
                                `Import ${currentReview?.create.toLocaleString() ?? 0} New / Update ${currentReview?.logisticsUpdates.toLocaleString() ?? 0} Logistics`}
                            variant="primary"
                            className="max-w-full !whitespace-normal text-center"
                            onClick={() => void handleImport()}
                            disabled={reviewLoading || !currentReview || currentReview.create + currentReview.logisticsUpdates === 0 ||
                                currentReview.setupErrors.length > 0 ||
                                (currentReview.amountDifferences > 0 && !amountsReviewed)}
                        />
                    ) : step === 'mapping' ? (
                        <Button
                            text={reviewLoading || !currentReview ? 'Checking orders...' :
                                unmatched.length > 0 ? `${unmatched.length} product(s) need mapping` : 'Next'}
                            variant="primary"
                            icon={confirmBlocked ? undefined : <ArrowRight size={14} />}
                            onClick={handleNext}
                            disabled={confirmBlocked}
                            data-import-primary
                        />
                    ) : canGoNext() ? (
                        <Button text="Next" variant="primary" icon={<ArrowRight size={14} />} onClick={handleNext} />
                    ) : null}
                </div>
            </div>
        </div>
    );

    return (
        <Modal
            title={`Import ${platformName} Invoices — ${stepTitles[step] || ''}`}
            isOpen={isOpen}
            onClose={step === 'importing' ? () => { /* blocked during import */ } : handleClose}
            size="xl"
            footer={footer}
            trapFocus
            initialFocusRef={shopSelectRef}
        >
              {needsReupload && !parseResult && <p role="status" className="mb-3 text-sm text-amber-800">Upload the original workbook again so the updated importer can check for returns.</p>}
              {recovered?.parseResult && !needsReupload && <p role="status" className="mb-3 text-sm text-amber-800">Recovered an import from this browser. Review fresh counts before importing; completed orders are checked for duplicates.</p>}
              {recoveryFailed && <p role="alert" className="mb-3 text-sm text-red-700">Browser recovery could not be saved. Keep this page open to preserve your import setup.</p>}
              {/* Step indicators */}
            <div className="flex gap-1 mb-4">
                {STEPS.slice(0, 4).map((s, i) => (
                    <div
                        key={s}
                        className={`h-1 flex-1 rounded-full ${i <= Math.min(stepIndex, 3) ? 'bg-primary-500' : 'bg-neutral-200'}`}
                    />
                ))}
            </div>

            <div style={{ minHeight: 300 }}>
                {step === 'upload' && renderUpload()}
                {step === 'preview' && renderPreview()}
                {step === 'mapping' && renderMapping()}
                {step === 'configure' && renderConfigure()}
                {step === 'importing' && renderImporting()}
                {step === 'done' && renderDone()}
            </div>
        </Modal>
    );
};

export default ImportInvoicesModal;
