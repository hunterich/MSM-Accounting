import { useId } from 'react';
import { useWarehouses } from '../../hooks/useInventory';

interface WarehouseSelectProps {
    label: string;
    value: string;
    onChange: (warehouseId: string) => void;
    required?: boolean;
    disabled?: boolean;
}

export default function WarehouseSelect({ label, value, onChange, required, disabled }: WarehouseSelectProps) {
    const id = useId();
    const { data: warehouses = [], isPending, isError } = useWarehouses();
    const missingSelection = value && !warehouses.some(warehouse => warehouse.id === value);

    return (
        <div>
            <label htmlFor={id} className="block mb-1.5 text-sm font-semibold text-neutral-700">
                {label}{required && ' *'}
            </label>
            <select
                id={id}
                className="block w-full h-10 rounded-md border border-neutral-300 bg-neutral-0 px-3 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100"
                value={value}
                onChange={event => onChange(event.target.value)}
                required={required}
                disabled={disabled || isPending || isError || warehouses.length === 0}
                aria-describedby={isError || (!isPending && warehouses.length === 0) ? `${id}-help` : undefined}
            >
                <option value="" disabled={Boolean(value)}>
                    {isPending ? 'Loading warehouses…' : 'Select a warehouse'}
                </option>
                {missingSelection && <option value={value}>Saved warehouse</option>}
                {warehouses.map(warehouse => (
                    <option key={warehouse.id} value={warehouse.id}>{warehouse.name} ({warehouse.code})</option>
                ))}
            </select>
            {isError ? (
                <p id={`${id}-help`} className="mt-1 text-xs text-red-700">Could not load warehouses.</p>
            ) : !isPending && warehouses.length === 0 && (
                <p id={`${id}-help`} className="mt-1 text-xs text-neutral-600">Set up a warehouse in Inventory → Warehouses.</p>
            )}
        </div>
    );
}
