import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import ListPage from '../../components/Layout/ListPage';
import Button from '../../components/UI/Button';
import Input from '../../components/UI/Input';
import SearchableSelect from '../../components/UI/SearchableSelect';
import Table, { type TableColumn } from '../../components/UI/Table';
import { useItemPerWarehouse, useItemSkuIndex } from '../../hooks/useInventory';
import { useLanguageStore } from '../../stores/useLanguageStore';

type BalanceRow = { id: string; code: string; name: string; quantity: number; address: string };
const jakartaToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', dateStyle: 'short' }).format(new Date());

export default function ItemPerWarehouse() {
    const [itemId, setItemId] = useState('');
    const [asOfDate, setAsOfDate] = useState(jakartaToday);
    const language = useLanguageStore((state) => state.language);
    const index = useItemSkuIndex();
    const balances = useItemPerWarehouse(itemId, asOfDate);
    const options = useMemo(() => (index.data?.data ?? []).map((item) => ({
        value: item.id, label: item.name, subLabel: item.sku,
    })), [index.data]);
    const formatQty = new Intl.NumberFormat(language === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 4 });
    const unit = balances.data?.item.unit;
    const columns: TableColumn<BalanceRow>[] = [
        { key: 'name', label: 'Warehouse', sortable: true },
        { key: 'code', label: 'Code' },
        { key: 'quantity', label: 'Quantity on hand', align: 'right', sortable: true,
            render: (_, row) => <span className="whitespace-nowrap tabular-nums">{formatQty.format(row.quantity)} {unit}</span> },
        { key: 'address', label: 'Address', render: (_, row) => <span className="whitespace-pre-wrap">{row.address}</span> },
    ];
    const rows = (balances.data?.rows ?? []).map(({ warehouse, quantity }) => ({
        id: warehouse?.id ?? 'unassigned',
        name: warehouse?.name ?? 'Unassigned',
        code: warehouse?.code ?? '—',
        address: warehouse?.address || '—',
        quantity: Number(quantity),
    }));
    const hasSelection = Boolean(itemId && asOfDate);

    return (
        <ListPage title="Item per Warehouse" filters={
            <div className="flex w-full flex-wrap items-end gap-3">
                <SearchableSelect className="grow basis-64 sm:max-w-lg" label="Item" portal options={options} value={itemId}
                    onChange={setItemId} disabled={index.isLoading} placeholder={index.isLoading ? 'Loading items…' : 'Search by item name or SKU'} />
                <Input id="warehouse-as-of" label="As of date" type="date" value={asOfDate}
                    onChange={(event) => setAsOfDate(event.target.value)} wrapperClassName="mb-0" />
                <Button text="Refresh" variant="secondary" icon={<RefreshCw size={15} />} disabled={!hasSelection || balances.isFetching}
                    onClick={() => { void balances.refetch(); }} />
            </div>
        }>
            {index.isError && <p role="alert" className="p-4 text-sm text-danger-700">Unable to load items. Refresh the page to try again.</p>}
            {hasSelection ? <Table columns={columns} data={rows} isLoading={balances.isLoading} error={balances.error} />
                : <p className="p-4 text-sm text-neutral-600">{itemId ? 'Choose an as-of date to see stock on hand.' : 'Choose an item to see its stock on hand by warehouse.'}</p>}
        </ListPage>
    );
}
