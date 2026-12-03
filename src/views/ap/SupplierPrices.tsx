import { useMemo, useState, type FormEvent } from 'react';
import { Pencil, Plus, Search } from 'lucide-react';
import { dateInTimezone } from '../../../lib/purchase-order-auto-close-config';
import ListPage from '../../components/Layout/ListPage';
import Button from '../../components/UI/Button';
import Modal from '../../components/UI/Modal';
import SearchableSelect from '../../components/UI/SearchableSelect';
import Table, { type TableColumn } from '../../components/UI/Table';
import { useAllVendors } from '../../hooks/useAP';
import { useCatalogPagination } from '../../hooks/useCatalogPagination';
import { useModulePermissions } from '../../hooks/useModulePermissions';
import { useOrganizationSettings } from '../../hooks/useOrganizationSettings';
import { useSaveSupplierPrice, useSupplierPriceHistory, useSupplierPriceItems, type SupplierPrice } from '../../hooks/useSupplierPrices';
import { translate } from '../../i18n/language';
import { useLanguageStore } from '../../stores/useLanguageStore';
import { formatIDR } from '../../utils/formatters';

const inputClass = 'w-full rounded-md border border-neutral-300 bg-white px-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const displayDate = (date: string) => date.split('-').reverse().join('/');

type PriceForm = {
    existing?: SupplierPrice;
    vendorId: string;
    itemId: string;
    effectiveDate: string;
    price: string;
    notes: string;
};

export default function SupplierPrices() {
    const language = useLanguageStore((s) => s.language) ?? 'en';
    const t = (text: string) => translate(language, text);
    const { canCreate, canEdit } = useModulePermissions('ap_vendors');
    const { data: orgSettings } = useOrganizationSettings();
    const vendors = useAllVendors({ status: 'ALL' });
    const [vendorId, setVendorId] = useState('');
    const [effectiveDate, setEffectiveDate] = useState('');
    const [search, setSearch] = useState('');
    const paging = useCatalogPagination({ vendorId, effectiveDate, search: search.trim() });
    const history = useSupplierPriceHistory(paging.query);
    const save = useSaveSupplierPrice();
    const [form, setForm] = useState<PriceForm | null>(null);
    const items = useSupplierPriceItems(form !== null && !form.existing);
    const [formError, setFormError] = useState('');

    const vendorOptions = useMemo(() => (vendors.data ?? []).map((vendor) => ({
        value: vendor.id, label: vendor.name, subLabel: vendor.code, active: vendor.status === 'Active',
    })), [vendors.data]);
    const itemOptions = useMemo(() => (items.data ?? []).map((item) => ({
        value: item.id, label: item.name, subLabel: item.sku, unit: item.unit,
    })), [items.data]);

    const openForm = (existing?: SupplierPrice) => {
        save.reset();
        setFormError('');
        setForm({
            existing,
            vendorId: existing?.vendorId ?? (vendorOptions.some((vendor) => vendor.value === vendorId && vendor.active) ? vendorId : ''),
            itemId: existing?.itemId ?? '',
            effectiveDate: existing?.effectiveDate ?? dateInTimezone(new Date(), orgSettings?.timezone || 'Asia/Jakarta'),
            price: existing?.price ?? '',
            notes: existing?.notes ?? '',
        });
    };

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!form || save.isPending) return;
        if (!form.vendorId || !form.itemId) {
            setFormError(t('Select a supplier and an item.'));
            return;
        }
        const values = { price: form.price, notes: form.notes };
        setFormError('');
        try {
            await save.mutateAsync(form.existing ? { ...values, id: form.existing.id } : {
                ...values, vendorId: form.vendorId, itemId: form.itemId, effectiveDate: form.effectiveDate,
            });
            if (!form.existing) {
                setVendorId(form.vendorId);
                setEffectiveDate('');
                setSearch('');
                paging.onPageChange(1);
            }
            setForm(null);
        } catch (error) {
            setFormError(error instanceof Error ? error.message : t('Could not save the price.'));
        }
    };

    const columns: TableColumn<SupplierPrice>[] = [
        { key: 'effectiveDate', label: t('Effective date'), render: (_, row) => displayDate(row.effectiveDate) },
        { key: 'vendor', label: t('Supplier'), render: (_, row) => row.vendor.name },
        { key: 'item', label: t('Item'), render: (_, row) => <span>{row.item.name} <span className="text-xs text-neutral-500">{row.item.sku}</span></span> },
        { key: 'unit', label: t('Unit') },
        { key: 'price', label: t('Unit price'), align: 'right', render: (_, row) => formatIDR(row.price) },
        { key: 'notes', label: t('Notes') },
    ];
    if (canEdit) columns.push({
        key: 'actions', label: '', align: 'right',
        render: (_, row) => <Button size="icon" variant="ghost" aria-label={`${t('Edit price')} — ${row.item.sku} — ${displayDate(row.effectiveDate)}`}
            icon={<Pencil size={14} />} onClick={() => openForm(row)} />,
    });

    const unit = form?.existing?.unit ?? itemOptions.find((item) => item.value === form?.itemId)?.unit;
    return (
        <ListPage title={t('Supplier Prices')}
            actions={canCreate && <Button text={t('New price')} icon={<Plus size={16} />} onClick={() => openForm()} />}
            filters={<div className="flex w-full flex-wrap items-end gap-3">
                <SearchableSelect className="!mb-0 w-64 max-w-full [&>label]:mb-1 [&>div:first-of-type]:min-h-7" label={t('Supplier')} placeholder={t('All suppliers')}
                    value={vendorId} onChange={setVendorId} portal
                    options={[{ value: '', label: t('All suppliers') }, ...vendorOptions]} disabled={vendors.isError} />
                <label className="text-sm font-medium text-neutral-700">{t('Effective date')}
                    <input className={`${inputClass} mt-1 block h-10`} type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} />
                </label>
                <label className="relative text-sm font-medium text-neutral-700">{t('Item')}
                    <Search size={15} className="pointer-events-none absolute bottom-3 left-3 text-neutral-400" />
                    <input className={`${inputClass} mt-1 block h-10 pl-8`} placeholder={t('Search SKU or name')}
                        value={search} onChange={(event) => setSearch(event.target.value)} />
                </label>
            </div>}>
            {vendors.isError && <div className="mb-3 flex items-center gap-2 text-sm" role="alert">
                {t('Could not load suppliers.')} <Button size="sm" variant="secondary" text={t('Retry')} onClick={() => void vendors.refetch()} />
            </div>}
            <Table columns={columns} data={history.data?.data ?? []} error={history.error} isLoading={history.isPending}
                pagination={{ ...paging, total: history.data?.total, busy: history.isFetching }} />
            {form && <Modal isOpen title={t(form.existing ? 'Edit price' : 'New price')} onClose={() => { if (!save.isPending) setForm(null); }}>
                <form onSubmit={submit}>
                    {form.existing ? (
                        <p className="mb-4 text-sm text-neutral-700">{form.existing.vendor.name} · {form.existing.item.name} · {displayDate(form.effectiveDate)}</p>
                    ) : (
                        <>
                            <SearchableSelect label={t('Supplier')} placeholder={t('Select supplier')} portal value={form.vendorId}
                                options={vendorOptions.filter((vendor) => vendor.active)} disabled={vendors.isPending || vendors.isError || save.isPending}
                                onChange={(value) => setForm({ ...form, vendorId: value })} />
                            <SearchableSelect label={t('Item')} placeholder={t('Select item')} portal value={form.itemId}
                                options={itemOptions} disabled={items.isPending || items.isError || save.isPending}
                                onChange={(value) => setForm({ ...form, itemId: value })} />
                            {items.isError && <div className="mb-3 flex items-center gap-2 text-sm" role="alert">
                                {t('Could not load items.')} <Button size="sm" variant="secondary" text={t('Retry')} onClick={() => void items.refetch()} />
                            </div>}
                        </>
                    )}
                    <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
                        {!form.existing && <label className="text-sm font-medium text-neutral-700">{t('Effective date')}
                            <input type="date" required className={`${inputClass} mt-1 h-10`} value={form.effectiveDate}
                                onChange={(event) => setForm({ ...form, effectiveDate: event.target.value })} />
                        </label>}
                        <label className="text-sm font-medium text-neutral-700">{t('Unit price')} (IDR{unit ? ` / ${unit}` : ''})
                            <input type="number" required min="0" max="9999999999999.99" step="0.01" className={`${inputClass} mt-1 h-10`}
                                value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} />
                        </label>
                        <label className="text-sm font-medium text-neutral-700 sm:col-span-2">{t('Notes')}
                            <textarea maxLength={500} rows={2} className={`${inputClass} mt-1 py-2`} value={form.notes}
                                onChange={(event) => setForm({ ...form, notes: event.target.value })} />
                        </label>
                    </fieldset>
                    {formError && <p className="mt-3 text-sm text-danger-700" role="alert">{formError}</p>}
                    <div className="mt-5 flex justify-end gap-2">
                        <Button variant="secondary" text={t('Cancel')} disabled={save.isPending} onClick={() => setForm(null)} />
                        <Button type="submit" text={t('Save price')} loading={save.isPending} />
                    </div>
                </form>
            </Modal>}
        </ListPage>
    );
}
