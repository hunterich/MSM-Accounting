import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/apiClient';
import { stockStatusOf } from '../utils/inventoryStock';
import type {
  ListResponse,
  InventoryItem, RawInventoryItem,
  ItemCategory, RawItemCategory,
  StockAdjustment, RawStockAdjustment,
  AdjType, AdjStatus,
} from '../types';

export const INV_KEYS = {
    items:        ['invItems'] as const,
    item:         (id: string) => ['invItems', id] as const,
    skuIndex:     ['itemSkuIndex'] as const,
    categories:   ['invItemCategories'] as const,
    adjustments:  ['invAdjustments'] as const,
    adjustment:   (id: string) => ['invAdjustments', id] as const,
    warehouses:   ['invWarehouses'] as const,
    valuation:    (filters: Record<string, unknown>) => ['invValuation', filters] as const,
    counts:       ['invStockCounts'] as const,
    count:        (id: string) => ['invStockCounts', id] as const,
    countJournal: (id: string) => ['invStockCounts', id, 'journal'] as const,
};

// ── Status / Type maps ────────────────────────────────────────────────────────

const ADJ_TYPE_DOWN: Record<string, AdjType>   = { QUANTITY: 'Quantity', VALUE: 'Value' };
const ADJ_TYPE_UP:   Record<string, string>    = { Quantity: 'QUANTITY', Value: 'VALUE' };

const ADJ_STATUS_DOWN: Record<string, AdjStatus> = { DRAFT: 'Draft', APPROVED: 'Approved', VOID: 'Void' };
const ADJ_STATUS_UP:   Record<string, string>    = { Draft: 'DRAFT', Approved: 'APPROVED' };

// ── Normalizers ───────────────────────────────────────────────────────────────

function normalizeItem(raw: RawInventoryItem): InventoryItem {
    const stock = Number(raw.openingStock ?? raw.stockQty ?? raw.stock ?? 0);
    const currentStock = Number(raw.currentStock ?? stock);
    const reorderPoint = Number(raw.reorderPoint ?? 0);
    return {
        id:                       raw.id,
        sku:                      raw.sku      || '',
        code:                     raw.sku      || raw.id,
        name:                     raw.name     || '',
        type:                     raw.type     || '',
        categoryId:               raw.categoryId || null,
        category:                 raw.category?.name || '',
        categoryCode:             raw.category?.code || '',
        stock,
        currentStock,
        cost:  Number(raw.cost  ?? raw.costPrice  ?? 0),
        price: Number(raw.price ?? raw.sellingPrice ?? 0),
        unit:  raw.unit || 'PCS',
        purchaseUnit:             raw.purchaseUnit || '',
        purchaseConversionFactor: raw.purchaseConversionFactor != null ? Number(raw.purchaseConversionFactor) : null,
        sellUnit:                 raw.sellUnit || '',
        sellConversionFactor:     raw.sellConversionFactor != null ? Number(raw.sellConversionFactor) : null,
        notes:       raw.notes || '',
        description: raw.description || '',
        barcode:     raw.barcode || '',
        weight:      raw.weight != null ? Number(raw.weight) : '',
        openingStock: stock,
        reorderPoint,
        inventoryAccountId: raw.inventoryAccountId || '',
        revenueAccountId:   raw.revenueAccountId   || '',
        cogsAccountId:      raw.cogsAccountId      || '',
        isActive:           raw.isActive !== false,
        status: ({ out: 'Out of Stock', low: 'Low Stock', in: 'In Stock' } as const)[stockStatusOf(currentStock, reorderPoint)],
    };
}

function normalizeItemCategory(raw: RawItemCategory): ItemCategory {
    return {
        id:          raw.id,
        name:        raw.name        || '',
        code:        raw.code        || '',
        description: raw.description || '',
        isActive:    raw.isActive !== false,
        skuSequence: raw.skuSequence ?? 0,
    };
}

function normalizeAdjustment(raw: RawStockAdjustment): StockAdjustment {
    return {
        id:     raw.number || raw.id,
        postsLineAccounts: raw.postsLineAccounts === true,
        _id:    raw.id,
        number: raw.number || '',
        date:   raw.date ? String(raw.date).slice(0, 10) : '',
        type:   ADJ_TYPE_DOWN[raw.type ?? ''] ?? (raw.type as AdjType),
        reason: raw.reason || '',
        notes:  raw.notes  || '',
        status: ADJ_STATUS_DOWN[raw.status ?? ''] ?? (raw.status as AdjStatus),
        lines:  (raw.lines || []).map((l) => ({
            ...l,
            oldQty:     Number(l.oldQty     ?? 0),
            newQty:     Number(l.newQty     ?? 0),
            qtyDiff:    Number(l.qtyDiff    ?? 0),
            unitCost:   Number(l.unitCost   ?? 0),
            totalValue: Number(l.totalValue ?? 0),
        })),
    };
}

// ── Items ─────────────────────────────────────────────────────────────────────

export function useItems(filters: Record<string, unknown> = {}) {
    return useQuery({
        queryKey: [...INV_KEYS.items, filters],
        queryFn:  () => api.get<ListResponse<RawInventoryItem>>('/api/v1/items', filters),
        select:   (res) => ({
            ...res,
            data: (res.data || []).map(normalizeItem),
        }),
        staleTime: 30_000,
    });
}

/** Every item matching `filters`, fetched page by page. Use for item pickers:
 *  /items is paginated (default 20, max 100 per page), so a single useItems()
 *  call silently hides the rest of the catalog. Same result shape as useItems. */
export function useAllItems(filters: Record<string, unknown> = {}) {
    return useQuery({
        // Prefixed with INV_KEYS.items so item mutations invalidate it too.
        queryKey: [...INV_KEYS.items, 'all', filters],
        queryFn:  () => fetchAllItemsRaw(filters),
        select:   (res) => ({
            ...res,
            data: (res.data || []).map(normalizeItem),
        }),
        staleTime: 30_000,
    });
}

async function fetchAllItemsRaw(filters: Record<string, unknown>): Promise<ListResponse<RawInventoryItem>> {
    const limit = 100;
    const first = await api.get<ListResponse<RawInventoryItem>>('/api/v1/items', { ...filters, page: 1, limit });
    const data = [...(first.data || [])];
    const pages = Math.ceil((first.total || 0) / limit);
    for (let page = 2; page <= pages; page++) {
        const res = await api.get<ListResponse<RawInventoryItem>>('/api/v1/items', { ...filters, page, limit });
        data.push(...(res.data || []));
    }
    return { ...first, data, page: 1, limit: data.length };
}

/** One-off fetch of every item matching `filters` (e.g. for CSV export). */
export async function fetchAllItems(filters: Record<string, unknown> = {}): Promise<InventoryItem[]> {
    const res = await fetchAllItemsRaw(filters);
    return (res.data || []).map(normalizeItem);
}

/** Lightweight, unpaginated index of ALL items (active + inactive) — only
 *  { id, sku, name, isActive }. Used for SKU cross-checking during marketplace
 *  import, where the paginated /items list (maxLimit:100) would hide items. */
export function useItemSkuIndex() {
    return useQuery({
        queryKey: INV_KEYS.skuIndex,
        queryFn:  () => api.get<{ data: Array<{ id: string; sku: string; name: string; isActive: boolean }> }>('/api/v1/items/sku-index'),
        staleTime: 30_000,
    });
}

export function useItem(id: string | undefined) {
    return useQuery({
        queryKey: INV_KEYS.item(id ?? ''),
        queryFn:  () => api.get<RawInventoryItem>(`/api/v1/items/${id}`),
        select:   normalizeItem,
        enabled:  Boolean(id),
        staleTime: 30_000,
    });
}

export function useCreateItem() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (body: unknown) => api.post('/api/v1/items', body),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
            qc.invalidateQueries({ queryKey: INV_KEYS.skuIndex });
        },
    });
}

export function useUpdateItem() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, ...updates }: Partial<InventoryItem> & { id: string }) =>
            api.put(`/api/v1/items/${id}`, updates),
        onSuccess: (_, vars) => {
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
            qc.invalidateQueries({ queryKey: INV_KEYS.item(vars.id) });
            qc.invalidateQueries({ queryKey: INV_KEYS.skuIndex });
        },
    });
}

export function useDeleteItem() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => api.delete(`/api/v1/items/${id}`),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
            qc.invalidateQueries({ queryKey: INV_KEYS.skuIndex });
        },
    });
}

// ── Item Categories ───────────────────────────────────────────────────────────

export function useItemCategories(options: { enabled?: boolean } = {}) {
    return useQuery({
        enabled: options.enabled,
        queryKey: INV_KEYS.categories,
        queryFn:  () => api.get<ListResponse<RawItemCategory>>('/api/v1/item-categories', { limit: 200 }),
        select:   (res) => (res.data || []).map(normalizeItemCategory),
        staleTime: 60_000,
    });
}

export function useCreateItemCategory() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (body: Partial<ItemCategory>) => api.post('/api/v1/item-categories', body),
        onSuccess: () => qc.invalidateQueries({ queryKey: INV_KEYS.categories }),
    });
}

export function useUpdateItemCategory() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, ...updates }: Partial<ItemCategory> & { id: string }) =>
            api.put(`/api/v1/item-categories/${id}`, updates),
        onSuccess: () => qc.invalidateQueries({ queryKey: INV_KEYS.categories }),
    });
}

export function useDeleteItemCategory() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => api.delete(`/api/v1/item-categories/${id}`),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.categories });
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
        },
    });
}

export function useNextItemSku() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (categoryId: string) =>
            api.post<{ sku: string }>(`/api/v1/item-categories/${categoryId}/next-sku`, {}),
        onSuccess: () => qc.invalidateQueries({ queryKey: INV_KEYS.categories }),
    });
}

// ── Stock Adjustments ─────────────────────────────────────────────────────────

export function useStockAdjustments(filters: Record<string, unknown> = {}) {
    return useQuery({
        queryKey: [...INV_KEYS.adjustments, filters],
        queryFn:  () => api.get<ListResponse<RawStockAdjustment>>('/api/v1/stock-adjustments', filters),
        select:   (res) => ({
            ...res,
            data: (res.data || []).map(normalizeAdjustment),
        }),
        staleTime: 30_000,
    });
}

export function useCreateStockAdjustment() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (body: Partial<StockAdjustment>) => api.post('/api/v1/stock-adjustments', {
            ...body,
            type:   ADJ_TYPE_UP[body.type   ?? ''] ?? body.type   ?? 'QUANTITY',
            status: ADJ_STATUS_UP[body.status ?? ''] ?? body.status ?? 'DRAFT',
        }),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.adjustments });
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
        },
    });
}

// ── Warehouses ────────────────────────────────────────────────────────────────

export type Warehouse = {
    id: string;
    name: string;
    code: string;
    description: string | null;
    contactName: string | null;
    address: string | null;
};

type WarehouseDetails = Omit<Warehouse, 'id'>;

export function useWarehouses(options: { enabled?: boolean } = {}) {
    return useQuery({
        enabled: options.enabled,
        queryKey: INV_KEYS.warehouses,
        queryFn:  () => api.get<{ data?: Warehouse[] } | Warehouse[]>('/api/v1/warehouses'),
        select:   (res) => (Array.isArray(res) ? res : (res.data ?? [])),
        staleTime: 60_000,
    });
}

export function useSaveWarehouse() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ id, details }: { id?: string; details: WarehouseDetails }) => id
            ? api.put<Warehouse>(`/api/v1/warehouses/${id}`, details)
            : api.post<Warehouse>('/api/v1/warehouses', details),
        onSuccess: () => Promise.all([
            queryClient.invalidateQueries({ queryKey: INV_KEYS.warehouses }),
            queryClient.invalidateQueries({ queryKey: [...INV_KEYS.items, 'per-warehouse'] }),
        ]),
    });
}

type WarehouseBalances = {
    item: { id: string; sku: string; name: string; unit: string };
    rows: { warehouse: Pick<Warehouse, 'id' | 'code' | 'name' | 'address'> | null; quantity: string }[];
};

export function useItemPerWarehouse(itemId: string, asOfDate: string) {
    return useQuery({
        queryKey: [...INV_KEYS.items, 'per-warehouse', itemId, asOfDate],
        enabled: Boolean(itemId && asOfDate),
        queryFn: () => api.get<WarehouseBalances>('/api/v1/inventory/item-per-warehouse', { itemId, asOfDate }),
    });
}

// ── Stock Valuation ───────────────────────────────────────────────────────────

export interface StockValuationRow {
    itemId: string;
    sku: string;
    itemName: string;
    /** False for a deactivated item still holding quantity or value. */
    isActive?: boolean;
    category?: string;
    categoryId?: string;
    qtyOnHand: number;
    avgUnitCost: number;
    totalValue: number;
    warehouseId?: string;
    warehouseName?: string;
}

export interface StockValuationResult {
    rows: StockValuationRow[];
    totalValue: number;
}

// Shape actually returned by GET /api/v1/inventory/valuation.
interface RawStockValuationItem {
    itemId: string;
    sku: string;
    name: string;
    categoryId: string | null;
    unit: string;
    isActive?: boolean;
    totalQty: number | string;
    avgCost: number | string;
    totalValue: number | string;
}

export interface RawStockValuationResponse {
    items: RawStockValuationItem[];
    summary: { totalItems: number; totalValue: number | string };
}

// Maps the endpoint's { items, summary } payload to the { rows, totalValue }
// shape the views expect (name→itemName, totalQty→qtyOnHand, avgCost→avgUnitCost).
export function mapStockValuationResponse(res: RawStockValuationResponse): StockValuationResult {
    return {
        rows: (res?.items ?? []).map((it) => ({
            itemId: it.itemId,
            sku: it.sku,
            itemName: it.name,
            isActive: it.isActive !== false,
            categoryId: it.categoryId ?? undefined,
            qtyOnHand: Number(it.totalQty ?? 0),
            avgUnitCost: Number(it.avgCost ?? 0),
            totalValue: Number(it.totalValue ?? 0),
        })),
        totalValue: Number(res?.summary?.totalValue ?? 0),
    };
}

export function useStockValuation(filters: Record<string, unknown> = {}) {
    return useQuery({
        queryKey: INV_KEYS.valuation(filters),
        queryFn:  () => api.get<RawStockValuationResponse>('/api/v1/inventory/valuation', filters),
        select:   mapStockValuationResponse,
        staleTime: 30_000,
    });
}

export function useUpdateStockAdjustment() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, ...updates }: Partial<StockAdjustment> & { id: string }) =>
            api.put(`/api/v1/stock-adjustments/${id}`, {
                ...updates,
                ...(updates.type   && { type:   ADJ_TYPE_UP[updates.type]     ?? updates.type }),
                ...(updates.status && { status: ADJ_STATUS_UP[updates.status] ?? updates.status }),
            }),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.adjustments });
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
        },
    });
}

export function useVoidStockAdjustment() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => api.post(`/api/v1/stock-adjustments/${id}/void`, {}),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.adjustments });
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
        },
    });
}

// ── Costing Method Recalculation ─────────────────────────────────────────────

export interface RecalculateCostingResult {
    itemsRecalculated: number;
    totalValueChange: number;
    journalEntryId: string;
}

export function useRecalculateCosting() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (body: { newMethod: 'FIFO' | 'WEIGHTED_AVERAGE'; effectiveDate: string }) =>
            api.post<RecalculateCostingResult>('/api/v1/inventory/recalculate-costing', body),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: INV_KEYS.items });
            qc.invalidateQueries({ queryKey: ['invValuation'] });
            qc.invalidateQueries({ queryKey: ['organizationSettings'] });
        },
    });
}

// ── Stock Counts ──────────────────────────────────────────────────────────────

export interface StockCountLineRow {
    id: string; lineNo: number; itemId: string;
    systemQty: number; countedQty: number | null; unitCost: number; note: string | null;
    liveSystemQty?: number; changedSinceCount?: boolean;
    item?: { id: string; name: string; sku: string };
}

export interface StockCount {
    id: string; number: string; date: string; status: string;
    warehouseId: string | null; categoryId: string | null; countedBy: string | null;
    notes: string | null; generatedAdjustmentId: string | null;
    lines?: StockCountLineRow[]; _count?: { lines: number };
}

export function useStockCounts(filters: Record<string, unknown> = {}) {
    return useQuery({
        queryKey: [...INV_KEYS.counts, filters],
        queryFn: () => api.get<ListResponse<StockCount>>('/api/v1/stock-counts', filters),
        staleTime: 15_000,
    });
}

export function useStockCount(id: string | undefined) {
    return useQuery({
        queryKey: INV_KEYS.count(id ?? ''),
        queryFn: () => api.get<StockCount>(`/api/v1/stock-counts/${id}`),
        enabled: Boolean(id),
        staleTime: 5_000,
    });
}

export function useStockCountJournal(id: string | undefined, enabled = true) {
    return useQuery({
        queryKey: INV_KEYS.countJournal(id ?? ''),
        queryFn: () => api.get<import('./useAP').JournalDetail | null>(`/api/v1/stock-counts/${id}/journal`),
        enabled: Boolean(id) && enabled,
        staleTime: 10_000,
    });
}

export function useCreateStockCount() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (body: { date: string; warehouseId?: string; categoryId?: string; countedBy?: string; notes?: string }) =>
            api.post<StockCount>('/api/v1/stock-counts', body),
        onSuccess: () => qc.invalidateQueries({ queryKey: INV_KEYS.counts }),
    });
}

export function useUpdateStockCount() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ id, ...body }: { id: string; notes?: string; countedBy?: string; lines?: Array<{ itemId: string; countedQty?: number | null; note?: string }> }) =>
            api.put<StockCount>(`/api/v1/stock-counts/${id}`, body),
        onSuccess: (_d, { id }) => { qc.invalidateQueries({ queryKey: INV_KEYS.count(id) }); qc.invalidateQueries({ queryKey: INV_KEYS.counts }); },
    });
}

function countAction(action: 'submit' | 'reopen' | 'post' | 'cancel') {
    return function useCountAction() {
        const qc = useQueryClient();
        return useMutation({
            mutationFn: (id: string) => api.post<StockCount>(`/api/v1/stock-counts/${id}/${action}`, {}),
            onSuccess: (_d, id) => {
                qc.invalidateQueries({ queryKey: INV_KEYS.count(id) });
                qc.invalidateQueries({ queryKey: INV_KEYS.counts });
                if (action === 'post') { qc.invalidateQueries({ queryKey: INV_KEYS.items }); qc.invalidateQueries({ queryKey: INV_KEYS.adjustments }); qc.invalidateQueries({ queryKey: INV_KEYS.countJournal(id) }); }
            },
        });
    };
}
export const useSubmitStockCount = countAction('submit');
export const useReopenStockCount = countAction('reopen');
export const usePostStockCount   = countAction('post');
export const useCancelStockCount = countAction('cancel');
