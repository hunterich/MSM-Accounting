import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import type { createSupplierPriceInput, supplierPriceValues } from '../../lib/supplier-prices';
import { api } from '../api/apiClient';
import type { ListResponse } from '../types';
import { INV_KEYS } from './useInventory';

const PATH = '/api/v1/supplier-prices';
const KEY = ['supplierPrices'] as const;

export type SupplierPrice = {
    id: string;
    vendorId: string;
    itemId: string;
    vendor: { name: string; code: string };
    item: { name: string; sku: string };
    unit: string;
    effectiveDate: string;
    price: string;
    notes: string | null;
};

export function useSupplierPriceHistory(filters: Record<string, string | number>) {
    return useQuery({
        queryKey: [...KEY, 'history', filters],
        queryFn: () => api.get<ListResponse<SupplierPrice>>(PATH, filters),
    });
}

export function useSupplierPriceItems(enabled: boolean) {
    return useQuery({
        queryKey: [...INV_KEYS.items, 'supplierPricePicker'],
        queryFn: () => api.get<Array<{ id: string; name: string; sku: string; unit: string }>>(`${PATH}/items`),
        enabled,
        staleTime: 30_000,
    });
}

export function useSupplierPricesForOrder(vendorId: string, date: string, enabled: boolean) {
    return useQuery({
        queryKey: [...KEY, 'order', vendorId, date],
        queryFn: () => api.get<Array<{ itemId: string; unit: string; price: number }>>(`${PATH}/for-order`, { vendorId, date }),
        enabled: enabled && Boolean(vendorId && date),
        retry: false,
    });
}

export function useSaveSupplierPrice() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (input: z.infer<typeof createSupplierPriceInput> | (z.infer<typeof supplierPriceValues> & { id: string })) => {
            if (!('id' in input)) return api.post(PATH, input);
            const { id, ...values } = input;
            return api.put(`${PATH}/${id}`, values);
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
    });
}
