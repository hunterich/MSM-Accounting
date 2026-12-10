import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { adjustmentSchema, zodToFormErrors } from '../../utils/formSchemas';
import Input from '../../components/UI/Input';
import Button from '../../components/UI/Button';
import ClosedPeriodBanner from '../../components/UI/ClosedPeriodBanner';
import FormPage from '../../components/Layout/FormPage';
import { useStockAdjustments, useAllItems, useCreateStockAdjustment, useUpdateStockAdjustment } from '../../hooks/useInventory';
import { useChartOfAccounts } from '../../hooks/useGL';
import { useModulePermissions } from '../../hooks/useModulePermissions';
import OffsetAccountSelect from '../../components/UI/OffsetAccountSelect';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/apiClient';
import { useLanguageStore } from '../../stores/useLanguageStore';
import { translate } from '../../i18n/language';
import { businessToday } from '../../utils/businessDate';

interface AdjustmentLineDraft {
    id?: string;
    itemId?: string;
    accountId?: string;
    oldQty?: number;
    newQty?: number;
    qtyDiff?: number;
    unitCost?: number;
}

interface AdjustmentDraft {
    id?: string;
    date?: string;
    type?: string;
    reason?: string;
    notes?: string;
    status?: string;
    postsLineAccounts?: boolean;
    items?: AdjustmentLineDraft[];
    lines?: AdjustmentLineDraft[];
}

interface AdjustmentFormData {
    id: string;
    date: string;
    type: string;
    reason: string;
    notes: string;
    status: string;
}

interface AdjustmentItemForm {
    id: string;
    itemId: string;
    accountId: string;
    oldQty: number;
    newQty: number;
    qtyDiff: number;
    unitCost: number;
}

type AdjustmentErrors = Record<string, string | null | undefined>;

const buildFormData = (adj: AdjustmentDraft | null) => {
    if (!adj) {
        return {
            id: '',
            date: businessToday(),
            type: 'Quantity',
            reason: '',
            notes: '',
            status: 'Draft'
        };
    }
    return {
        id: adj.id || '',
        date: adj.date || '',
        type: adj.type || 'Quantity',
        reason: adj.reason || '',
        notes: adj.notes || '',
        status: adj.status || 'Draft'
    };
};

const buildItems = (adj: AdjustmentDraft | null, defaultAccountId: string): AdjustmentItemForm[] => {

    const savedLines = adj?.lines ?? adj?.items;
    if (savedLines && savedLines.length > 0) {
        return savedLines.map((line, index) => ({
            id: line.id || `line-${index}-${Date.now()}`,
            itemId: line.itemId || '',
            accountId: line.accountId || defaultAccountId,
            oldQty: line.oldQty || 0,
            newQty: line.newQty || 0,
            qtyDiff: line.qtyDiff || 0,
            unitCost: line.unitCost || 0
        }));
    }

    return [{
        id: `line-0-${Date.now()}`,
        itemId: '',
        accountId: defaultAccountId,
        oldQty: 0,
        newQty: 0,
        qtyDiff: 0,
        unitCost: 0
    }];
};

const AdjustmentForm = () => {
    const navigate = useNavigate();
    const { canEdit } = useModulePermissions('inv_adj');
    const [searchParams] = useSearchParams();
    const adjId = searchParams.get('id') || '';
    const rawMode = searchParams.get('mode');
    const mode = rawMode === 'view' || rawMode === 'edit' ? rawMode : 'new';
    const isViewMode = mode === 'view';

    const createAdjustment = useCreateStockAdjustment();
    const updateAdjustmentMutation = useUpdateStockAdjustment();
    const { data: adjustmentsData, isLoading: adjustmentsLoading } = useStockAdjustments();
    const adjustments = adjustmentsData?.data ?? [];
    // Inventory cleanup remains available after an item is deactivated.
    const { data: itemsData, isLoading: itemsLoading } = useAllItems({ isActive: 'all' });
    const products = itemsData?.data ?? [];
    const { data: allAccounts = [], isLoading: accountsLoading } = useChartOfAccounts({ withControlFlags: 1 });
    const language = useLanguageStore(s => s.language) ?? 'en';
    const defaultAccount = useQuery({ queryKey: ['stockAdjustmentDefaultAccount'], queryFn: () => api.get<{ accountId: string }>('/api/v1/stock-adjustments/default-account'), refetchOnWindowFocus: false });
    const defaultAccountId = defaultAccount.data?.accountId ?? '';

    const isSaving = createAdjustment.isPending || updateAdjustmentMutation.isPending;
    const isPageLoading = adjustmentsLoading || itemsLoading || accountsLoading || defaultAccount.isLoading;

    const selectedAdj = useMemo(() => adjustments.find((a) => a.id === adjId || a._id === adjId) || null, [adjId, adjustments]);

    const expenseTargetAccounts = useMemo(() => {
        return allAccounts.filter(
            (account) =>
                account.isPostable &&
                account.isActive &&
                !account.isPartyControlAccount &&
                (account.type === 'Expense' || account.type === 'Cost of Goods Sold' || account.type === 'Asset' || account.type === 'Equity')
        );
    }, [allAccounts]);

    const [formData, setFormData] = useState<AdjustmentFormData>(() => buildFormData(selectedAdj));
    const [items, setItems] = useState<AdjustmentItemForm[]>(() => buildItems(selectedAdj, defaultAccountId));
    const [errors, setErrors] = useState<AdjustmentErrors>({});

    useEffect(() => {
        setFormData(buildFormData(selectedAdj));
        setItems(buildItems(selectedAdj, defaultAccountId));
        setErrors({});
    }, [selectedAdj, adjId, defaultAccountId]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        setFormData((prev) => ({ ...prev, [name]: value }));
        if (errors[name]) setErrors((prev) => ({ ...prev, [name]: null }));
    };

    const handleItemSelect = (lineId: string, productId: string) => {
        const product = products.find((p) => p.id === productId) as any;
        if (product) {
            setItems((prev) => prev.map((line) => {
                if (line.id === lineId) {
                    return {
                        ...line,
                        itemId: productId,
                        oldQty: Number(product.qtyOnHand || product.stock || 0),
                        newQty: Number(product.qtyOnHand || product.stock || 0),
                        qtyDiff: 0,
                        unitCost: Number(product.unitPrice || product.cost || 0)
                    };
                }
                return line;
            }));
        } else {
            setItems((prev) => prev.map((line) => line.id === lineId ? { ...line, itemId: '', oldQty: 0, newQty: 0, qtyDiff: 0, unitCost: 0 } : line));
        }
    };

    const updateLine = (id: string, field: keyof AdjustmentItemForm, value: string | number) => {
        setItems((prev) => prev.map((line) => {
            if (line.id === id) {
                const updatedLine = { ...line, [field]: value } as AdjustmentItemForm;
                if (field === 'newQty') {
                    updatedLine.qtyDiff = updatedLine.newQty - updatedLine.oldQty;
                } else if (field === 'qtyDiff') {
                    updatedLine.newQty = updatedLine.oldQty + updatedLine.qtyDiff;
                }
                return updatedLine;
            }
            return line;
        }));
    };

    const addLine = () => {
        setItems((prev) => [
            ...prev,
            {
                id: `line-${prev.length}-${Date.now()}`,
                itemId: '',
                accountId: defaultAccountId,
                oldQty: 0,
                newQty: 0,
                qtyDiff: 0,
                unitCost: 0
            }
        ]);
    };

    const removeLine = (id: string) => {
        if (items.length > 1) {
            setItems((prev) => prev.filter((line) => line.id !== id));
        }
    };

    const handleSubmit = async (e: React.FormEvent<HTMLFormElement> | React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        if (isViewMode) {
            navigate('/inventory/adjustments');
            return;
        }
        if (defaultAccount.isError) {
            alert('Could not load the stock adjustment default account. Please try again.');
            return;
        }

        const validItems = items.filter((line) => line.itemId && (line.qtyDiff !== 0 || line.unitCost > 0));
        const result = adjustmentSchema.safeParse({ ...formData, items: validItems });
        if (!result.success) { setErrors(zodToFormErrors(result.error)); return; }

        const payload = {
            number: formData.id || undefined,
            date:   formData.date,
            type:   formData.type,
            reason: formData.reason,
            status: formData.status,
            notes:  formData.notes,
            lines:  validItems.map((line) => ({
                itemId:     line.itemId,
                accountId:  line.accountId,
                oldQty:     line.oldQty,
                newQty:     line.newQty,
                qtyDiff:    line.qtyDiff,
                unitCost:   line.unitCost,
            })),
        };

        try {
            if (mode === 'edit' && selectedAdj) {
                await updateAdjustmentMutation.mutateAsync({ id: selectedAdj._id || selectedAdj.id, ...payload } as any);
            } else {
                await createAdjustment.mutateAsync(payload as any);
            }
            navigate('/inventory/adjustments');
        } catch (err) {
            alert(`Failed to save adjustment: ${err instanceof Error ? err.message : 'Unknown error'}`);
        }
    };

    return (
        <FormPage
            title={mode === 'new' ? 'New Inventory Adjustment' : `Adjustment ${selectedAdj?.id || ''}`}
            backTo="/inventory/adjustments"
            isLoading={isPageLoading}
            actions={
                <div className="flex gap-2">
                    <Button text="Cancel" variant="secondary" onClick={() => navigate('/inventory/adjustments')} disabled={isSaving} />
                    {!isViewMode && <Button text={isSaving ? 'Saving...' : 'Save Adjustment'} variant="primary" onClick={handleSubmit} disabled={isSaving} />}
                    {isViewMode && <Button text="Edit Adjustment" variant="primary" disabled={!canEdit} onClick={() => navigate(`/inventory/adjustments/edit?id=${adjId}&mode=edit`)} />}
                </div>
            }
        >
            <form onSubmit={handleSubmit} className="grid grid-cols-12 gap-5">
                {!isViewMode && (
                    <div className="col-span-12">
                        <ClosedPeriodBanner date={formData.date} />
                    </div>
                )}
                <div className="col-span-12">
                    <div className="bg-neutral-0 border border-neutral-200 rounded-lg p-5">
                        <div className="text-base font-semibold text-neutral-800 mb-4 pb-3 border-b border-neutral-100">Adjustment Details</div>
                        <div className="grid grid-cols-12 gap-x-5 gap-y-4">
                            <div className="col-span-6">
                                <Input
                                    label="Reference Number"
                                    name="id"
                                    placeholder="Leave blank to auto-generate"
                                    value={formData.id}
                                    onChange={handleChange}
                                    disabled={isViewMode || mode === 'edit'}
                                />
                            </div>
                            <div className="col-span-3">
                                <Input
                                    label="Date *"
                                    name="date"
                                    type="date"
                                    value={formData.date}
                                    onChange={handleChange}
                                    disabled={isViewMode}
                                    error={errors.date}
                                />
                            </div>
                            <div className="col-span-3">
                                <label className="form-label block mb-1">Adjustment Type <span className="text-danger-500">*</span></label>
                                <select
                                    name="type"
                                    className="w-full h-10 px-3 rounded-md border text-sm border-neutral-300 bg-neutral-0 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:bg-neutral-100"
                                    value={formData.type}
                                    onChange={handleChange}
                                    disabled={isViewMode}
                                >
                                    <option value="Quantity">Quantity Adjustment</option>
                                    <option value="Value">Value Adjustment</option>
                                </select>
                            </div>
                            <div className="col-span-6">
                                <Input
                                    label="Reason *"
                                    name="reason"
                                    placeholder="e.g. Damage, Shrinkage, Initial Stock"
                                    value={formData.reason}
                                    onChange={handleChange}
                                    disabled={isViewMode}
                                    error={errors.reason}
                                />
                            </div>
                            <div className="col-span-3">
                                <label className="form-label block mb-1">Status</label>
                                <select
                                    name="status"
                                    className="w-full h-10 px-3 rounded-md border text-sm border-neutral-300 bg-neutral-0 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:bg-neutral-100"
                                    value={formData.status}
                                    onChange={handleChange}
                                    disabled={isViewMode}
                                >
                                    <option value="Draft">Draft</option>
                                    <option value="Approved">Approved</option>
                                </select>
                            </div>
                            <div className="col-span-12">
                                <Input
                                    label="Notes"
                                    name="notes"
                                    placeholder="Additional information"
                                    value={formData.notes}
                                    onChange={handleChange}
                                    disabled={isViewMode}
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <div className="col-span-12">
                    <div className="bg-neutral-0 border border-neutral-200 rounded-lg p-5 mt-4">
                        <div className="flex justify-between items-center mb-4 pb-3 border-b border-neutral-100">
                            <div className="text-base font-semibold text-neutral-800">Adjustment Items</div>
                            <Button text="Add Line" size="small" variant="secondary" onClick={addLine} disabled={isViewMode} />
                        </div>
                        {errors.items ? <div className="w-full mt-1 text-xs text-danger-500 mb-3">{errors.items}</div> : null}
                        <div className="overflow-x-auto">
                            <table className="w-full border-collapse text-sm min-w-[800px]">
                                <thead>
                                    <tr>
                                        <th className="text-left p-2 border-b border-neutral-200 font-semibold text-neutral-600 w-[25%]">Item</th>
                                        <th className="text-left p-2 border-b border-neutral-200 font-semibold text-neutral-600 w-[20%]">Adjustment Account</th>
                                        <th className="text-center p-2 border-b border-neutral-200 font-semibold text-neutral-600 w-[10%]">Current Qty</th>
                                        <th className="text-center p-2 border-b border-neutral-200 font-semibold text-neutral-600 w-[10%]">New Qty</th>
                                        <th className="text-center p-2 border-b border-neutral-200 font-semibold text-neutral-600 w-[10%]">Qty Diff</th>
                                        {formData.type === 'Value' && (
                                            <th className="text-right p-2 border-b border-neutral-200 font-semibold text-neutral-600 w-[15%]">Unit Cost</th>
                                        )}
                                        <th className="p-2 border-b border-neutral-200 w-[5%]"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {items.length === 0 ? (
                                        <tr>
                                            <td colSpan={7} className="text-center p-6 text-neutral-400">
                                                No items added
                                            </td>
                                        </tr>
                                    ) : items.map((line) => (
                                        <tr key={line.id} className="border-b border-neutral-100">
                                            <td className="p-2">
                                                <select
                                                    className="block w-full px-2 text-sm leading-normal text-neutral-900 bg-neutral-0 border border-neutral-300 rounded-md min-h-8 focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100 disabled:cursor-not-allowed"
                                                    value={line.itemId}
                                                    onChange={(e) => handleItemSelect(line.id, e.target.value)}
                                                    disabled={isViewMode}
                                                >
                                                    <option value="">Select Item...</option>
                                                    {products.map((p) => (
                                                        <option key={p.id} value={p.id}>
                                                            {p.name}{p.isActive ? '' : ' (Inactive)'}
                                                        </option>
                                                    ))}
                                                </select>
                                            </td>
                                            <td className="p-2">
                                                <OffsetAccountSelect
                                                    label="Stock adjustment offset account"
                                                    className="block w-full px-2 text-sm leading-normal text-neutral-900 bg-neutral-0 border border-neutral-300 rounded-md min-h-8 focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100 disabled:cursor-not-allowed"
                                                    value={line.accountId}
                                                    onChange={value => updateLine(line.id, 'accountId', value)}
                                                    disabled={isViewMode}
                                                    options={allAccounts.map(account => ({ value: account.id, label: `${account.code} - ${account.name}`, disabled: !expenseTargetAccounts.some(valid => valid.id === account.id) }))}
                                                />
                                                <p className="mt-1 text-xs text-neutral-600">{translate(language, selectedAdj && !selectedAdj.postsLineAccounts ? 'This older adjustment posts its net difference to the default variance account instead of the selected accounts.' : 'This line’s difference posts to this account.')}</p>
                                            </td>
                                            <td className="p-2 text-center text-neutral-600 bg-neutral-50 rounded">
                                                {line.oldQty}
                                            </td>
                                            <td className="p-2">
                                                <Input
                                                    type="number"
                                                    value={line.newQty}
                                                    onChange={(e) => updateLine(line.id, 'newQty', Number(e.target.value))}
                                                    inputClassName="min-h-8 px-2 text-sm text-center"
                                                    disabled={isViewMode || formData.type === 'Value'}
                                                />
                                            </td>
                                            <td className="p-2">
                                                <Input
                                                    type="number"
                                                    value={line.qtyDiff}
                                                    onChange={(e) => updateLine(line.id, 'qtyDiff', Number(e.target.value))}
                                                    inputClassName={`min-h-8 px-2 text-sm text-center ${line.qtyDiff < 0 ? 'text-danger-600' : line.qtyDiff > 0 ? 'text-success-600' : ''}`}
                                                    disabled={isViewMode || formData.type === 'Value'}
                                                />
                                            </td>
                                            {formData.type === 'Value' && (
                                                <td className="p-2">
                                                    <Input
                                                        type="number"
                                                        value={line.unitCost}
                                                        onChange={(e) => updateLine(line.id, 'unitCost', Number(e.target.value))}
                                                        inputClassName="min-h-8 px-2 text-sm text-right"
                                                        disabled={isViewMode}
                                                    />
                                                </td>
                                            )}
                                            <td className="p-2 text-center">
                                                <button
                                                    type="button"
                                                    onClick={() => removeLine(line.id)}
                                                    className="text-danger-500 hover:text-danger-700 text-lg font-bold bg-transparent border-0 cursor-pointer"
                                                    title="Remove"
                                                    disabled={isViewMode}
                                                >
                                                    ×
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </form>
        </FormPage>
    );
};

export default AdjustmentForm;
