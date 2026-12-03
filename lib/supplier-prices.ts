import { z } from 'zod';

export const supplierPriceDate = z.iso.date().refine((date) => !date.startsWith('0000'), 'Enter a valid date.');

export const supplierPriceValues = z.object({
  price: z.string().regex(/^\d{1,13}(?:\.\d{1,2})?$/, 'Enter a non-negative price with up to two decimal places.'),
  notes: z.string().trim().max(500, 'Notes must be 500 characters or fewer.').optional(),
});

export const createSupplierPriceInput = supplierPriceValues.extend({
  vendorId: z.string().trim().min(1, 'Select a supplier.'),
  itemId: z.string().trim().min(1, 'Select an item.'),
  effectiveDate: supplierPriceDate,
});

export const supplierPriceUnit = (unit: string) => unit.trim().toUpperCase();
export const supplierPriceKey = (itemId: string, unit: string) => `${itemId}:${supplierPriceUnit(unit)}`;
