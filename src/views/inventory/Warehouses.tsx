import React, { useState } from 'react';
import { Pencil, Plus, Save } from 'lucide-react';
import ListPage from '../../components/Layout/ListPage';
import Button from '../../components/UI/Button';
import Input from '../../components/UI/Input';
import Modal from '../../components/UI/Modal';
import Table, { type TableColumn } from '../../components/UI/Table';
import { useSaveWarehouse, useWarehouses, type Warehouse } from '../../hooks/useInventory';
import { useModulePermissions } from '../../hooks/useModulePermissions';

type WarehouseDraft = { id?: string; code: string; name: string; contactName: string; description: string; address: string };

const emptyDraft: WarehouseDraft = { code: '', name: '', contactName: '', description: '', address: '' };
const textareaClass = 'block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500';

export default function Warehouses() {
    const { canCreate, canEdit } = useModulePermissions('inv_items');
    const { data: warehouses = [], isLoading, error } = useWarehouses();
    const saveWarehouse = useSaveWarehouse();
    const [search, setSearch] = useState('');
    const [draft, setDraft] = useState<WarehouseDraft | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);

    const startEdit = (warehouse?: Warehouse) => {
        setSaveError(null);
        setDraft(warehouse ? {
            id: warehouse.id, code: warehouse.code, name: warehouse.name,
            contactName: warehouse.contactName ?? '', description: warehouse.description ?? '', address: warehouse.address ?? '',
        } : emptyDraft);
    };
    const update = (field: Exclude<keyof WarehouseDraft, 'id'>, value: string) => {
        setDraft((current) => current && { ...current, [field]: value });
    };
    const close = () => { if (!saveWarehouse.isPending) setDraft(null); };
    const save = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!draft || saveWarehouse.isPending) return;
        const code = draft.code.trim();
        const name = draft.name.trim();
        if (!code || !name) {
            setSaveError('Enter a warehouse code and name.');
            return;
        }
        setSaveError(null);
        try {
            await saveWarehouse.mutateAsync({ id: draft.id, details: {
                code, name,
                contactName: draft.contactName.trim() || null,
                description: draft.description.trim() || null,
                address: draft.address.trim() || null,
            } });
            setDraft(null);
        } catch (cause) {
            setSaveError(cause instanceof Error ? cause.message : 'Unable to save the warehouse.');
        }
    };

    const term = search.trim().toLocaleLowerCase();
    const rows = warehouses.filter((warehouse) => [warehouse.code, warehouse.name, warehouse.address]
        .some((value) => value?.toLocaleLowerCase().includes(term)));
    const columns: TableColumn<Warehouse>[] = [
        { key: 'code', label: 'Code', sortable: true },
        { key: 'name', label: 'Warehouse', sortable: true },
        { key: 'contactName', label: 'Person in charge' },
        { key: 'address', label: 'Address', render: (_, row) => <span className="whitespace-pre-wrap">{row.address || '—'}</span> },
    ];
    if (canEdit) columns.push({ key: 'action', label: 'Actions', align: 'right', render: (_, row) => (
        <Button variant="tertiary" size="small" text="Edit" aria-label={`Edit ${row.name}`} icon={<Pencil size={14} />} onClick={() => startEdit(row)} />
    ) });

    return (
        <ListPage title="Warehouses"
            actions={canCreate && <Button text="New Warehouse" icon={<Plus size={16} />} onClick={() => startEdit()} />}
            tools={<div>
                <label htmlFor="warehouse-search" className="sr-only">Search warehouses</label>
                <Input id="warehouse-search" type="search" placeholder="Search warehouses" value={search}
                    onChange={(event) => setSearch(event.target.value)} wrapperClassName="mb-0" />
            </div>}>
            <Table columns={columns} data={rows} isLoading={isLoading} error={error} showCount countLabel="warehouses" />
            {draft && <Modal isOpen onClose={close} title={draft.id ? 'Edit Warehouse' : 'New Warehouse'} size="md">
                <form onSubmit={(event) => { void save(event); }}>
                    <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-[1fr_2fr]">
                        <Input id="warehouse-code" label="Code" required value={draft.code} onChange={(event) => update('code', event.target.value)} />
                        <Input id="warehouse-name" label="Name" required value={draft.name} onChange={(event) => update('name', event.target.value)} />
                    </div>
                    <Input id="warehouse-contact" label="Person in charge" value={draft.contactName} onChange={(event) => update('contactName', event.target.value)} />
                    <label htmlFor="warehouse-description" className="mb-2 block text-sm font-medium text-neutral-700">Description</label>
                    <textarea id="warehouse-description" className={`${textareaClass} mb-4`} rows={2} maxLength={500}
                        value={draft.description} onChange={(event) => update('description', event.target.value)} />
                    <label htmlFor="warehouse-address" className="mb-2 block text-sm font-medium text-neutral-700">Address</label>
                    <textarea id="warehouse-address" className={textareaClass} rows={3} maxLength={500}
                        value={draft.address} onChange={(event) => update('address', event.target.value)} />
                    {saveError && <p role="alert" className="mt-3 text-sm text-danger-700">{saveError}</p>}
                    <div className="mt-4 flex justify-end gap-2">
                        <Button text="Cancel" variant="secondary" onClick={close} disabled={saveWarehouse.isPending} />
                        <Button text="Save Warehouse" type="submit" icon={<Save size={16} />} loading={saveWarehouse.isPending} />
                    </div>
                </form>
            </Modal>}
        </ListPage>
    );
}
