import { z } from 'zod';
import { passwordSchema } from '@/lib/password';
import { MARKETPLACE_IMPORT_BATCH_SIZE } from '@/lib/marketplace-import-limits';
import { FEE_ONLY_ACCOUNT_FIELDS, isSettlementFeeKey } from '@/src/utils/settlementMapping';

// Remove creation defaults before making update fields optional. Zod 4's
// .partial() otherwise reapplies those defaults to omitted persisted fields.
// Supplied values retain their validators and nested defaults.
function optionalInput<T extends z.ZodType>(field: T): z.ZodOptional<T> {
  return z.optional(field instanceof z.ZodDefault ? field.removeDefault() : field) as z.ZodOptional<T>;
}
function partialInput<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([key, field]) =>
    [key, z.optional(field instanceof z.ZodDefault ? field.removeDefault() : field)],
  )) as { [K in keyof T]: z.ZodOptional<T[K]> };
  return z.object(shape);
}
const decimalCoerce = z.coerce
  .number({ error: 'Must be a number' })
  .finite('Must be a finite number');

export const decimalNumber = decimalCoerce;

export const positiveDecimal = decimalCoerce.min(0, {
  message: 'Must be greater than or equal to 0',
});

// Preserve decimal strings through validation for exact ledger calculations.
const ledgerAmountInput = z.union([
  z.string().trim().regex(/^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i).refine(value => Number.isFinite(Number(value))),
  positiveDecimal,
]);
const invoicePercentInput = ledgerAmountInput.refine(value => Number(value) <= 100, 'Must be less than or equal to 100');
export const exactDecimalInput = z.union([
  z.string().trim().regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i).refine(value => Number.isFinite(Number(value))),
  z.number().finite(),
]);

export const isoDateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const invoiceLineInputSchema = z.object({
  itemId: z.string().trim().optional(),
  code: z.string().trim().optional(),
  description: z.string().trim().min(1, 'Description is required'),
  quantity: ledgerAmountInput,
  unit: z.string().trim().min(1).default('PCS'),
  price: ledgerAmountInput,
  discountPct: invoicePercentInput.default(0),
  taxable: z.boolean().nullish(),
});

export const invoiceTaxInputSchema = z.object({
  enabled: z.boolean().default(true),
  inclusive: z.boolean().default(false),
  rate: invoicePercentInput.default(11),
});

// Additional cost on a document (freight, insurance, handling). Posts to its own
// GL account. Shared by bill/invoice/PO charge arrays.
export const documentChargeSchema = z.object({
  lineNo: z.number().int().positive().optional(),
  label: z.string().trim().min(1, 'Cost label is required'),
  accountId: z.string().trim().optional(),
  amount: positiveDecimal.default(0),
  taxRate: positiveDecimal.max(100).optional(),
});

const invoiceChargeInputSchema = documentChargeSchema.extend({
  amount: ledgerAmountInput.default(0),
  taxRate: invoicePercentInput.optional(),
});

export const createInvoiceInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  customerId: z.string().trim().min(1),
  warehouseId: z.string().trim().min(1).optional(),
  /** A manually typed number ("Manual" on the form); empty/absent = auto-numbered per org settings. */
  number: z.string().trim().max(64).optional(),
  invoiceType: z.string().trim().default('Sales Invoice'),
  salesTypeId: z.string().trim().nullish(),
  issueDate: isoDateString,
  dueDate: isoDateString.optional(),
  shippingDate: isoDateString.optional(),
  poNumber: z.string().trim().optional(),
  email: z.string().trim().email().optional(),
  billingAddress: z.string().trim().optional(),
  shippingAddress: z.string().trim().optional(),
  currency: z.string().trim().default('IDR'),
  discountPct: invoicePercentInput.default(0),
  tax: invoiceTaxInputSchema.optional(),
  notes: z.string().trim().optional(),
  lines: z.array(invoiceLineInputSchema).min(1, 'At least one invoice line is required'),
  charges: z.array(invoiceChargeInputSchema).optional(),
});

export const updateInvoiceAmountsSchema = z.object({
  lines: z.array(invoiceLineInputSchema.extend({
    id: z.string().trim().min(1).optional(),
    itemId: invoiceLineInputSchema.shape.itemId.nullable(),
    code: invoiceLineInputSchema.shape.code.nullable(),
  })).min(1, 'At least one invoice line is required').optional(),
  charges: z.array(invoiceChargeInputSchema.extend({
    accountId: invoiceChargeInputSchema.shape.accountId.nullable(),
  })).optional(),
  discountPct: invoicePercentInput.optional(),
  taxEnabled: z.boolean().optional(),
  taxInclusive: z.boolean().optional(),
  taxRate: invoicePercentInput.optional(),
});

// A calendar date (YYYY-MM-DD) or a full ISO-8601 timestamp, as the invoice
// form sends `toISOString()` for changed dates.
const isoDateOrTimestamp = z.string().trim().refine(
  value => /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value) && !Number.isNaN(Date.parse(value)),
  'Expected an ISO date',
);
const optionalText = z.string().trim().nullish();

/**
 * Header fields an invoice edit may write. Anything else in the body (relation
 * writes such as `customer`/`createdBy`/`organization`, bookkeeping columns such
 * as `deletedAt`/`postingTracked`) is stripped so it never reaches Prisma.
 * Amount fields are parsed separately by `updateInvoiceAmountsSchema`.
 */
export const updateInvoiceHeaderSchema = z.object({
  customerId: z.string().trim().min(1).optional(),
  number: z.string().trim().min(1).max(64).optional(),
  invoiceType: z.string().trim().min(1).optional(),
  salesTypeId: z.string().trim().min(1).nullish(),
  issueDate: isoDateOrTimestamp.optional(),
  dueDate: isoDateOrTimestamp.nullish(),
  shippingDate: isoDateOrTimestamp.nullish(),
  poNumber: optionalText,
  email: z.string().trim().email().or(z.literal('')).nullish(),
  billingAddress: optionalText,
  shippingAddress: optionalText,
  shippingCarrier: optionalText,
  trackingNumber: optionalText,
  currency: z.string().trim().min(1).optional(),
  notes: optionalText,
  status: z.enum(['DRAFT', 'SENT', 'PAID', 'OVERDUE', 'VOID', 'PENDING_APPROVAL']).optional(),
});

export const createInvoiceResponseSchema = z.object({
  id: z.string(),
  number: z.string(),
  subtotal: decimalNumber,
  discountAmount: decimalNumber,
  taxAmount: decimalNumber,
  totalAmount: decimalNumber,
  currency: z.string(),
});

export const journalAmountInput = ledgerAmountInput;

export const journalLineInputSchema = z
  .object({
    accountId: z.string().trim().min(1, 'Account is required'),
    description: z.string().trim().optional(),
    debit: journalAmountInput.default(0),
    credit: journalAmountInput.default(0),
  })
  .superRefine((line, ctx) => {
    if (Number(line.debit) > 0 && Number(line.credit) > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A line cannot have both debit and credit values',
      });
    }

    if (Number(line.debit) === 0 && Number(line.credit) === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A line must have debit or credit amount',
      });
    }
  });

export const createJournalEntryInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  date: isoDateString,
  periodId: z.string().trim().optional(),
  memo: z.string().trim().min(1, 'Memo is required'),
  source: z
    .enum(['MANUAL', 'ADJUSTMENT', 'ACCRUAL', 'PREPAYMENT', 'DEPRECIATION', 'CLOSING', 'OPENING', 'REVERSAL', 'SYSTEM'])
    .default('MANUAL'),
  status: z.enum(['DRAFT', 'POSTED']).default('POSTED'),
  lines: z.array(journalLineInputSchema).min(2, 'At least two lines are required'),
});

export const createJournalEntryResponseSchema = z.object({
  id: z.string(),
  entryNo: z.string(),
  totalDebit: decimalNumber,
  totalCredit: decimalNumber,
  status: z.enum(['DRAFT', 'POSTED']),
});

export const accountTypeSchema = z.enum(['Asset', 'Liability', 'Equity', 'Revenue', 'Expense']);
export const normalSideSchema = z.enum(['Debit', 'Credit']);

const accountBaseFields = {
  code: z.string().trim().min(1, 'Account code is required'),
  name: z.string().trim().min(1, 'Account name is required'),
  type: accountTypeSchema,
  parentId: z.string().trim().min(1).nullable().optional(),
  isPostable: z.boolean().default(true),
  isActive: z.boolean().default(true),
  reportGroup: z.string().trim().nullable().optional(),
  reportSubGroup: z.string().trim().optional(),
  cashFlowClass: z.enum(['CASH', 'OPERATING', 'FIXED_ASSET', 'ACCUMULATED_DEPRECIATION', 'LONG_TERM_LIABILITY', 'DEPRECIATION_EXPENSE']).nullable().optional(),
  normalSide: normalSideSchema.optional(),
};

export const createAccountInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  ...accountBaseFields,
});

export const updateAccountInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  code: accountBaseFields.code.optional(),
  name: accountBaseFields.name.optional(),
  type: accountBaseFields.type.optional(),
  parentId: accountBaseFields.parentId,
  isPostable: optionalInput(accountBaseFields.isPostable),
  isActive: optionalInput(accountBaseFields.isActive),
  reportGroup: accountBaseFields.reportGroup.optional(),
  reportSubGroup: accountBaseFields.reportSubGroup.optional(),
  cashFlowClass: accountBaseFields.cashFlowClass,
  normalSide: accountBaseFields.normalSide,
});

export const dashboardSummaryQuerySchema = z.object({
  organizationId: z.string().trim().min(1),
});

export const departmentInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  name: z.string().trim().min(1, 'Department name is required'),
});

export const positionInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  name: z.string().trim().min(1, 'Position name is required'),
});

export const accountingPeriodInputSchema = z
  .object({
    organizationId: z.string().trim().min(1),
    name: z.string().trim().min(1, 'Period name is required'),
    startDate: isoDateString,
    endDate: isoDateString,
    status: z.enum(['OPEN', 'CLOSED']).default('OPEN'),
    isLocked: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    if (value.endDate < value.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'endDate must be on or after startDate',
        path: ['endDate'],
      });
    }
  });

export const accountingPeriodCloseInputSchema = z.object({
  lock: z.boolean().default(true),
});

export const warehouseInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  code: z.string().trim().min(1, 'Warehouse code is required'),
  name: z.string().trim().min(1, 'Warehouse name is required'),
  description: z.string().trim().max(500).nullable().optional(),
  contactName: z.string().trim().max(120).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
});

const optionalNullableString = z.union([z.string(), z.null()]).optional();

const optionalEmailString = z
  .union([z.string().trim().email('Invalid email address'), z.literal(''), z.null()])
  .optional();

export const updateCustomerInputSchema = z.object({
  id: optionalNullableString,
  code: optionalNullableString,
  name: z.string().trim().min(1, 'Customer name is required').optional(),
  email: optionalEmailString,
  phone: optionalNullableString,
  website: optionalNullableString,
  contactPerson: optionalNullableString,
  billingAddress: optionalNullableString,
  shippingAddress: optionalNullableString,
  shippingSameAsBilling: z.boolean().optional(),
  address1: optionalNullableString,
  city: optionalNullableString,
  province: optionalNullableString,
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  taxable: z.boolean().optional(),
  paymentTerms: z.coerce.number().int().min(0, 'Payment terms must be non-negative').optional(),
  paymentTermsDays: z.coerce.number().int().min(0, 'Payment terms must be non-negative').optional(),
  defaultDiscount: positiveDecimal.max(100).optional(),
  creditLimit: positiveDecimal.optional(),
  openingBalance: positiveDecimal.optional(),
  initialBalance: positiveDecimal.optional(),
  useCategoryDefaults: z.boolean().optional(),
  categoryId: optionalNullableString,
  category: optionalNullableString,
});

export const createCustomerInputSchema = updateCustomerInputSchema.extend({
  name: z.string().trim().min(1, 'Customer name is required'),
}).superRefine((value, ctx) => {
  if (!value.code?.trim() && !value.id?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['code'],
      message: 'Customer code is required',
    });
  }
});

export const updateVendorInputSchema = z.object({
  code: optionalNullableString,
  name: z.string().trim().min(1, 'Vendor name is required').optional(),
  email: optionalEmailString,
  phone: optionalNullableString,
  paymentTerms: optionalNullableString,
  npwp: optionalNullableString,
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  defaultApAccountId: optionalNullableString,
  categoryId: optionalNullableString,
  category: optionalNullableString,
});

export const createVendorInputSchema = updateVendorInputSchema.extend({
  code: z.string().trim().min(1, 'Vendor code is required'),
  name: z.string().trim().min(1, 'Vendor name is required'),
  defaultApAccountId: z.string().trim().min(1, 'Default A/P account is required'),
});

export const customerCategoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required'),
  prefix: z.string().trim().min(1, 'Prefix is required').max(12, 'Prefix is too long'),
  defaultCreditLimit: positiveDecimal.default(0),
  defaultPaymentTerms: z.coerce.number().int().min(0, 'Default payment terms must be non-negative').default(0),
  defaultDiscount: positiveDecimal.max(100).default(0),
  description: optionalNullableString,
});

export const updateCustomerCategoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').optional(),
  prefix: z.string().trim().min(1, 'Prefix is required').max(12, 'Prefix is too long').optional(),
  defaultCreditLimit: positiveDecimal.optional(),
  defaultPaymentTerms: z.coerce.number().int().min(0, 'Default payment terms must be non-negative').optional(),
  defaultDiscount: positiveDecimal.max(100).optional(),
  description: optionalNullableString,
});

export const vendorCategoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required'),
  code: z.string().trim().min(1, 'Code is required').max(12, 'Code is too long'),
  defaultPaymentTerms: optionalNullableString,
  defaultApAccountId: optionalNullableString,
  description: optionalNullableString,
  isActive: z.boolean().default(true),
});

export const updateVendorCategoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').optional(),
  code: z.string().trim().min(1, 'Code is required').max(12, 'Code is too long').optional(),
  defaultPaymentTerms: optionalNullableString,
  defaultApAccountId: optionalNullableString,
  description: optionalNullableString,
  isActive: z.boolean().optional(),
});

export const itemCategoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required'),
  code: z.string().trim().min(1, 'Code is required').max(12, 'Code is too long'),
  description: optionalNullableString,
  isActive: z.boolean().default(true),
});

export const updateItemCategoryInputSchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').optional(),
  code: z.string().trim().min(1, 'Code is required').max(12, 'Code is too long').optional(),
  description: optionalNullableString,
  isActive: z.boolean().optional(),
});

export const updateItemInputSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').optional(),
  name: z.string().trim().min(1, 'Item name is required').optional(),
  categoryId: optionalNullableString,
  type: z.enum(['PRODUCT', 'SERVICE', 'RAW_MATERIAL', 'CONSUMABLE', 'FIXED_ASSET']).optional(),
  unit: z.string().trim().min(1, 'Unit is required').optional(),
  purchaseUnit: optionalNullableString,
  purchaseConversionFactor: positiveDecimal.optional().nullable(),
  sellUnit: optionalNullableString,
  sellConversionFactor: positiveDecimal.optional().nullable(),
  barcode: optionalNullableString,
  description: optionalNullableString,
  weight: positiveDecimal.optional().nullable(),
  cost: positiveDecimal.optional(),
  costPrice: positiveDecimal.optional(),
  price: positiveDecimal.optional(),
  sellingPrice: positiveDecimal.optional(),
  openingStock: positiveDecimal.optional(),
  reorderPoint: positiveDecimal.optional(),
  inventoryAccountId: optionalNullableString,
  revenueAccountId: optionalNullableString,
  cogsAccountId: optionalNullableString,
  isActive: z.boolean().optional(),
});

export const createItemInputSchema = updateItemInputSchema.extend({
  sku: z.string().trim().min(1, 'SKU is required'),
  name: z.string().trim().min(1, 'Item name is required'),
  unit: z.string().trim().min(1, 'Unit is required').default('PCS'),
  type: z.enum(['PRODUCT', 'SERVICE', 'RAW_MATERIAL', 'CONSUMABLE', 'FIXED_ASSET']).default('PRODUCT'),
  openingStock: positiveDecimal.default(0),
  reorderPoint: positiveDecimal.default(0),
  cost: positiveDecimal.optional(),
  costPrice: positiveDecimal.optional(),
  price: positiveDecimal.optional(),
  sellingPrice: positiveDecimal.optional(),
  isActive: z.boolean().default(true),
});

export const updateOrganizationSettingsInputSchema = z.object({
  legalName: z.string().trim().min(1, 'Legal company name is required').optional(),
  displayName: z.string().trim().min(1, 'Display name is required').optional(),
  npwp: optionalNullableString,
  isPkp: z.boolean().optional(),
  baseCurrency: z.string().trim().min(1, 'Base currency is required').optional(),
  timezone: z.string().trim().min(1, 'Timezone is required').optional(),
  locale: z.string().trim().min(1, 'Locale is required').optional(),
  fiscalYearStart: isoDateString.nullable().optional(),
  costingMethod: z.enum(['FIFO', 'WEIGHTED_AVERAGE']).nullable().optional(),
  costingMethodEffectiveDate: isoDateString.nullable().optional(),
  defaultCreditLimit: positiveDecimal.optional(),
  enforceCreditLimit: z.boolean().optional(),
  taxEnabled: z.boolean().optional(),
  taxDefaultRate: positiveDecimal.max(100).optional(),
  taxInclusiveByDefault: z.boolean().optional(),
  address: optionalNullableString,
  phone: optionalNullableString,
  companyEmail: optionalEmailString,
  logoUrl: optionalNullableString,
  financeEmail: optionalEmailString,
  invoiceReminders: z.boolean().optional(),
  paymentAlerts: z.boolean().optional(),
  dailySummary: z.boolean().optional(),
  accountDefaults: z.record(z.string().min(1), z.string()).optional(),
  approvalRequirements: z.record(z.string(), z.boolean()).optional(),
  requireDistinctApproverForAdmins: z.boolean().optional(),
  printSettings: z.object({
    showLogo: z.boolean().optional(),
    showLetterhead: z.boolean().optional(),
    accentColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Accent color must be a hex value like #1A2B3C').optional(),
    density: z.enum(['compact', 'comfortable', 'spacious']).optional(),
    defaultPaperSize: z.enum(['A4', 'A5']).optional(),
    showUnitColumn: z.boolean().optional(),
    showDiscountColumn: z.boolean().optional(),
    footerText: z.string().max(500).optional(),
    termsText: z.string().max(2000).optional(),
    showSignature: z.boolean().optional(),
    signatureLabel: z.string().max(120).optional(),
    signerName: z.string().max(120).optional(),
  }).optional(),
  defaultPaymentTerms: z.number().int().min(0).optional(),
  features: z.record(z.string(), z.boolean()).optional(),
  salesPolicy: z.object({
    blockSellBelowCost: z.boolean().optional(),
    requireSalesOrder: z.boolean().optional(),
  }).optional(),
  purchasePolicy: z.object({
    autoCloseEnabled: z.boolean().optional(),
    autoCloseDays: z.number().int().min(0).max(3650).optional(),
    allowAutoCloseOverride: z.boolean().optional(),
  }).optional(),
  // Pembatasan Tanggal Transaksi. `null` on a bound means no limit that way;
  // the server re-normalizes anyway, so this only has to reject nonsense.
  transactionDatePolicy: z.object({
    enabled: z.boolean().optional(),
    mode: z.enum(['WARN', 'BLOCK']).optional(),
    daysBefore: z.number().int().min(0).max(3650).nullable().optional(),
    daysAfter: z.number().int().min(0).max(3650).nullable().optional(),
  }).optional(),
  documentNumbering: z.record(
    z.string(),
    z.object({
      prefix: z.string().max(12).optional(),
      resetPeriod: z.enum(['monthly', 'yearly', 'never']).optional(),
      seqLength: z.number().int().optional(),
    }),
  ).optional(),
});

const documentLineSchema = z.object({
  lineNo: z.number().int().positive().optional(),
  itemId: z.string().trim().optional(),
  accountId: z.string().trim().optional(),
  purchaseOrderLineId: z.string().trim().optional(),
  // Transient (not a BillLine column): set on lines pulled from an existing
  // goods receipt so the bill bills already-received stock without re-incrementing
  // PurchaseOrderLine.receivedQty (which the receipt already did).
  alreadyReceived: z.boolean().optional(),
  description: z.string().trim().min(1, 'Description is required'),
  quantity: positiveDecimal.default(0),
  unit: z.string().trim().min(1).default('PCS'),
  price: positiveDecimal.default(0),
  discountPct: positiveDecimal.max(100).optional(),
  lineTotal: positiveDecimal.optional(),
  taxable: z.boolean().nullish(),
});

export const assetPurchaseLineSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('CREATE'), name: z.string().trim().min(1), categoryId: z.string().trim().min(1),
    usefulLifeMonths: z.coerce.number().int().min(1).optional(), salvageValue: positiveDecimal.optional(),
    serialNumber: z.string().trim().optional() }),
  z.object({ mode: z.literal('LINK'), assetId: z.string().trim().min(1) }),
]);
const billLineSchema = documentLineSchema.extend({ assetPurchase: assetPurchaseLineSchema.optional() });

export const billInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  vendorId: z.string().trim().min(1, 'Vendor is required'),
  vendorInvoiceNo: z.string().trim().optional(),
  poId: z.string().trim().optional(),
  issueDate: isoDateString,
  dueDate: isoDateString.optional(),
  status: z.enum(['DRAFT', 'OPEN', 'PENDING', 'PAID', 'OVERDUE', 'VOID']).default('DRAFT'),
  apAccountId: z.string().trim().optional(),
  taxRate: positiveDecimal.max(100).default(0),
  taxable: z.boolean().default(false),
  taxInclusive: z.boolean().default(false),
  withholdingRate: positiveDecimal.max(100).optional(),
  withholdingAmount: positiveDecimal.optional(),
  subtotal: positiveDecimal.default(0),
  taxAmount: positiveDecimal.default(0),
  totalAmount: positiveDecimal.default(0),
  notes: z.string().trim().optional(),
  lines: z.array(billLineSchema).default([]),
  charges: z.array(documentChargeSchema).optional(),
});

export const updateBillInputSchema = z.object({
  vendorId: z.string().trim().min(1).optional(),
  vendorInvoiceNo: z.string().trim().optional(),
  poId: z.string().trim().optional(),
  issueDate: isoDateString.optional(),
  dueDate: isoDateString.optional(),
  status: z.enum(['DRAFT', 'OPEN', 'PENDING', 'PAID', 'OVERDUE', 'VOID']).optional(),
  apAccountId: z.string().trim().optional(),
  taxRate: positiveDecimal.max(100).optional(),
  taxable: z.boolean().optional(),
  taxInclusive: z.boolean().optional(),
  withholdingRate: positiveDecimal.max(100).optional(),
  withholdingAmount: positiveDecimal.optional(),
  subtotal: positiveDecimal.optional(),
  taxAmount: positiveDecimal.optional(),
  totalAmount: positiveDecimal.optional(),
  notes: z.string().trim().optional(),
  lines: z.array(billLineSchema).optional(),
  charges: z.array(documentChargeSchema).optional(),
});

const nullableLooseString = z.union([z.string().trim(), z.literal(''), z.null()]).optional();

export const billImportSuggestionSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  confidence: z.coerce.number().min(0).max(1),
  reason: z.string().trim().min(1),
});

export const billImportLineSchema = z.object({
  lineNo: z.coerce.number().int().positive().default(1),
  rawText: z.string().default(''),
  supplierLabel: z.string().default(''),
  supplierSku: nullableLooseString,
  description: z.string().default(''),
  quantity: positiveDecimal.default(1),
  unit: z.string().trim().min(1).default('PCS'),
  price: positiveDecimal.default(0),
  lineTotal: positiveDecimal.default(0),
  itemId: nullableLooseString,
  accountId: nullableLooseString,
  itemSuggestion: billImportSuggestionSchema.nullable().optional(),
  reviewStatus: z.enum(['matched', 'needs_review']).default('needs_review'),
});

export const billImportReviewDataSchema = z.object({
  vendorId: nullableLooseString,
  vendorSuggestion: billImportSuggestionSchema.nullable().optional(),
  issueDate: z.union([isoDateString, z.literal('')]).default(''),
  dueDate: z.union([isoDateString, z.literal('')]).default(''),
  taxRate: positiveDecimal.default(0),
  taxAmount: positiveDecimal.default(0),
  subtotal: positiveDecimal.default(0),
  totalAmount: positiveDecimal.default(0),
  notes: z.string().default(''),
  lines: z.array(billImportLineSchema).default([]),
  needsReviewCount: z.coerce.number().int().min(0).default(0),
  readyToImport: z.boolean().default(false),
});

export const updateBillImportSessionInputSchema = z.object({
  reviewData: billImportReviewDataSchema,
});

export const finalizeBillImportInputSchema = z.object({
  reviewData: billImportReviewDataSchema.optional(),
});

const purchaseOrderLineSchema = documentLineSchema.extend({
  quantity: ledgerAmountInput.default(0),
  price: ledgerAmountInput.default(0),
  discountPct: invoicePercentInput.optional(),
  lineTotal: ledgerAmountInput.optional(),
});

export const purchaseOrderInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  vendorId: z.string().trim().min(1, 'Vendor is required'),
  // Optional manual PO number; blank/omitted → server allocates PO-####.
  number: z.string().trim().max(50, 'PO number is too long').optional(),
  date: isoDateString,
  expectedDate: isoDateString.optional(),
  autoCloseEnabled: z.boolean().optional(),
  autoCloseDays: z.number().int().min(0).max(3650).optional(),
  status: z.enum(['DRAFT', 'APPROVED', 'PARTIAL_RECEIVED', 'CLOSED', 'CANCELLED']).default('DRAFT'),
  taxRate: positiveDecimal.max(100).default(0),
  taxable: z.boolean().default(false),
  taxInclusive: z.boolean().default(false),
  subtotal: positiveDecimal.default(0),
  taxAmount: positiveDecimal.default(0),
  totalAmount: positiveDecimal.default(0),
  notes: z.string().trim().optional(),
  lines: z.array(purchaseOrderLineSchema).default([]),
  charges: z.array(documentChargeSchema).optional(),
});

export const updatePurchaseOrderInputSchema = z.object({
  vendorId: z.string().trim().min(1).optional(),
  date: isoDateString.optional(),
  expectedDate: isoDateString.nullish(),
  autoCloseEnabled: z.boolean().optional(),
  autoCloseDays: z.number().int().min(0).max(3650).optional(),
  status: z.enum(['DRAFT', 'APPROVED', 'PARTIAL_RECEIVED', 'CLOSED', 'CANCELLED']).optional(),
  taxRate: positiveDecimal.max(100).optional(),
  taxable: z.boolean().optional(),
  taxInclusive: z.boolean().optional(),
  subtotal: positiveDecimal.optional(),
  taxAmount: positiveDecimal.optional(),
  totalAmount: positiveDecimal.optional(),
  notes: z.string().trim().optional(),
  lines: z.array(purchaseOrderLineSchema).optional(),
  charges: z.array(documentChargeSchema).optional(),
});

const paymentAllocationBaseSchema = z.object({
  amountApplied: positiveDecimal.default(0),
  discountAmount: positiveDecimal.default(0),
  penaltyAmount: positiveDecimal.default(0),
});

export const arPaymentAllocationInputSchema = paymentAllocationBaseSchema.extend({
  invoiceId: z.string().trim().min(1, 'Invoice is required'),
});

export const apPaymentAllocationInputSchema = paymentAllocationBaseSchema.extend({
  billId: z.string().trim().min(1, 'Bill is required'),
});

const paymentBaseSchema = z.object({
  date: isoDateString,
  method: z.enum(['BANK_TRANSFER', 'CHECK', 'CREDIT_CARD', 'CASH', 'OTHER']).default('BANK_TRANSFER'),
  bankAccountId: z.string().trim().optional(),
  depositAccountId: z.string().trim().optional(),
  cashAccountId: z.string().trim().optional(),
  arAccountId: z.string().trim().optional(),
  apAccountId: z.string().trim().optional(),
  discountAccountId: z.string().trim().optional(),
  penaltyAccountId: z.string().trim().optional(),
  reference: z.string().trim().optional(),
  status: z.enum(['DRAFT', 'PROCESSING', 'COMPLETED', 'VOID']).default('DRAFT'),
  totalAmount: positiveDecimal,
});

export const arPaymentInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  customerId: z.string().trim().min(1, 'Customer is required'),
  ...paymentBaseSchema.shape,
  allocations: z.array(arPaymentAllocationInputSchema).optional(),
});

export const updateArPaymentInputSchema = partialInput(arPaymentInputSchema.omit({ organizationId: true }));

export const apPaymentInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  vendorId: z.string().trim().min(1, 'Vendor is required'),
  ...paymentBaseSchema.shape,
  allocations: z.array(apPaymentAllocationInputSchema).optional(),
});

export const updateApPaymentInputSchema = partialInput(apPaymentInputSchema.omit({ organizationId: true }));

// ── Marketplace import (POST /integrations/[id]/import) ───────────────────────
// Batch of marketplace orders, each line already mapped to a master item.
// Master-only rule: every line MUST carry an itemId (no unlinked lines).
export const marketplaceImportLineSchema = z.object({
  itemId: z.string().trim().min(1, 'Every line must map to a master item'),
  description: z.string().trim().min(1),
  sku: z.string().trim().default(''),
  quantity: ledgerAmountInput,
  unitPrice: ledgerAmountInput,
  sourceLineAmount: ledgerAmountInput.optional(),
});

export const marketplaceImportOrderSchema = z.object({
  orderNo: z.string().trim().min(1),
  issueDate: isoDateString,
  shipmentDate: isoDateString.optional(),
  orderStatus: z.string().trim().max(200).optional(),
  // Lines the marketplace reports as returned. The shipped sale is still imported
  // in full; these are noted on the invoice for a later linked sales return.
  returns: z.array(z.object({
    sku: z.string().trim().max(200).default(''),
    description: z.string().trim().max(500).default(''),
    quantity: ledgerAmountInput,
    status: z.string().trim().max(200).default(''),
  })).max(200).optional(),
  shippingAddress: z.string().trim().max(1000).optional(),
  shippingCarrier: z.string().trim().max(200).optional(),
  trackingNumber: z.string().trim().max(200).optional(),
  lines: z.array(marketplaceImportLineSchema).min(1),
});

export const marketplaceImportInputSchema = z.object({
  orders: z.array(marketplaceImportOrderSchema).min(1).max(MARKETPLACE_IMPORT_BATCH_SIZE, `Import at most ${MARKETPLACE_IMPORT_BATCH_SIZE} orders per request`),
  expectedReviewContext: z.string().max(2048).optional(),
  options: z.object({
    customerId: z.string().trim().optional(),
    recordPayment: z.boolean().default(true),
  }),
});

export const salesOrderItemInputSchema = z.object({
  productId: z.string().trim().optional(),
  code: z.string().trim().optional(),
  description: z.string().trim().min(1, 'Description is required'),
  quantity: positiveDecimal.default(1),
  unit: z.string().trim().min(1).default('PCS'),
  price: positiveDecimal.default(0),
  discount: positiveDecimal.max(100).default(0),
});

export const salesOrderInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  customerId: z.string().trim().optional(),
  customerName: z.string().trim().min(1, 'Customer name is required'),
  issueDate: isoDateString.optional(),
  expiryDate: isoDateString.optional(),
  number: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  // INVOICED is set only by converting to an invoice, PENDING_APPROVAL only by
  // the approval engine; a client cannot claim either.
  status: z.enum(['DRAFT', 'CONFIRMED']).default('DRAFT'),
  items: z.array(salesOrderItemInputSchema).default([]),
});

export const updateSalesOrderInputSchema = partialInput(salesOrderInputSchema.omit({ organizationId: true }).extend({
  status: z.enum(['DRAFT', 'CONFIRMED', 'CANCELLED']).default('DRAFT'),
}));

export const stockAdjustmentLineInputSchema = z.object({
  lineNo: z.number().int().positive().optional(),
  itemId: z.string().trim().min(1, 'Item is required'),
  accountId: z.string().trim().optional(),
  oldQty: decimalNumber.default(0),
  newQty: decimalNumber.default(0),
  qtyDiff: decimalNumber.optional(),
  unitCost: positiveDecimal.default(0),
  totalValue: decimalNumber.optional(),
});

export const stockAdjustmentInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  date: isoDateString,
  type: z.enum(['QUANTITY', 'VALUE']).default('QUANTITY'),
  reason: z.string().trim().min(1, 'Reason is required'),
  notes: z.string().trim().optional(),
  warehouseId: z.string().trim().optional(),
  status: z.enum(['DRAFT', 'APPROVED']).default('DRAFT'),
  lines: z.array(stockAdjustmentLineInputSchema).default([]),
});

export const updateStockAdjustmentInputSchema = partialInput(stockAdjustmentInputSchema.omit({ organizationId: true }));

export const stockCountCreateSchema = z.object({
  organizationId: z.string().trim().min(1),
  date: isoDateString,
  warehouseId: z.string().trim().optional(),
  categoryId: z.string().trim().optional(),
  countedBy: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

export const stockCountLineUpdateSchema = z.object({
  itemId: z.string().trim().min(1, 'Item is required'),
  countedQty: decimalNumber.nullable().optional(), // null = not counted
  note: z.string().trim().optional(),
});

export const stockCountUpdateSchema = z.object({
  notes: z.string().trim().optional(),
  countedBy: z.string().trim().optional(),
  lines: z.array(stockCountLineUpdateSchema).optional(),
});

export type StockCountCreateInput = z.infer<typeof stockCountCreateSchema>;
export type StockCountUpdateInput = z.infer<typeof stockCountUpdateSchema>;

export const createBankAccountInputSchema = z.object({
  name:           z.string().trim().min(1, 'Account name is required'),
  bankName:       z.string().trim().optional().nullable(),
  last4:          z.string().trim().max(20).optional().nullable(),
  currency:       z.string().trim().default('IDR'),
  openingBalance: z.coerce.number().default(0),
  isActive:       z.boolean().default(true),
});

export const updateBankAccountInputSchema = partialInput(createBankAccountInputSchema);

export type CreateBankAccountInput = z.infer<typeof createBankAccountInputSchema>;
export type UpdateBankAccountInput = z.infer<typeof updateBankAccountInputSchema>;

export const bankTransactionInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  number: z.string().trim().optional(),
  bankAccountId: z.string().trim().min(1, 'Bank account is required'),
  date: isoDateString,
  description: z.string().trim().min(1, 'Description is required'),
  amount: ledgerAmountInput,
  type: z.enum(['TRANSFER', 'EXPENSE', 'INCOME']),
  status: z.enum(['MATCHED', 'UNMATCHED']).default('UNMATCHED'),
  reference: z.string().trim().optional(),
  costCenter: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  taxType: z.enum(['NONE', 'PPN', 'GST', 'WITHHOLDING']).default('NONE'),
  taxRate: invoicePercentInput.default(0),
  toBankAccountId: z.string().trim().optional(),
  payee: z.string().trim().optional(),
  receivedFrom: z.string().trim().optional(),
  expenseAccountId: z.string().trim().optional(),
  incomeAccountId: z.string().trim().optional(),
});

export const updateBankTransactionInputSchema = partialInput(bankTransactionInputSchema.omit({ organizationId: true }));

export const employeeCompensationItemInputSchema = z.object({
  isFixed: z.boolean().nullish(),
  postingAccountId: z.string().trim().nullish(),
  id: z.string().trim().optional(),
  name: z.string().trim().min(1, 'Compensation item name is required'),
  amount: positiveDecimal.default(0),
});

export const employeeInputSchema = z.object({
  employmentEndDate: isoDateString.nullish(),
  contractEndDate: isoDateString.nullish(),
  leavingReason: z.string().trim().max(500).nullish(),
  ptkpStatus: z
    .enum(['TK/0', 'TK/1', 'TK/2', 'TK/3', 'K/0', 'K/1', 'K/2', 'K/3'])
    .nullish(),
  ptkpYear: z.number().int().min(2000).max(2100).nullish(),
  workWeekDays: z.union([z.literal(5), z.literal(6)]).default(5),
  organizationId: z.string().trim().min(1),
  name: z.string().trim().min(1, 'Employee name is required'),
  ktp: z.string().trim().optional(),
  dob: z.union([isoDateString, z.literal('')]).optional(),
  phone: z.string().trim().optional(),
  email: z.union([z.string().trim().email(), z.literal('')]).optional(),
  address: z.string().trim().optional(),
  joinDate: isoDateString,
  departmentId: z.string().trim().optional(),
  positionId: z.string().trim().optional(),
  department: z.string().trim().optional(),
  position: z.string().trim().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  type: z.enum(['FULL_TIME', 'CONTRACT']).default('FULL_TIME'),
  bankName: z.string().trim().optional(),
  accountNumber: z.string().trim().optional(),
  accountHolder: z.string().trim().optional(),
  npwp: z.string().trim().optional(),
  bpjsKesehatan: z.string().trim().optional(),
  bpjsKetenagakerjaan: z.string().trim().optional(),
  basicSalary: positiveDecimal.default(0),
  allowances: z.array(employeeCompensationItemInputSchema).default([]),
  deductions: z.array(employeeCompensationItemInputSchema).default([]),
});

export const updateEmployeeInputSchema = partialInput(employeeInputSchema.omit({ organizationId: true }));

// Per-shop accounting mappings stored on EcommerceConnection.mappings (JSONB).
// Account ids are nullable so an operator can save a partial draft.
const accountIdField = z.string().trim().min(1).nullable().optional();

const feesSchema = z.object({
  sellerDiscountAccountId: accountIdField,
  shippingVarianceAccountId: accountIdField,
  platformFeeAccountId: accountIdField,
  adjustmentAccountId: accountIdField,
  affiliateFeeAccountId: accountIdField,
  advertisingFeeAccountId: accountIdField,
  growthXtraAccountId: accountIdField,
  freeShippingXtraAccountId: accountIdField,
  otherPlatformFeeAccountId: accountIdField,
}).partial().passthrough();

const shippingSchema = z.object({
  buyerShippingRevenueAccountId: accountIdField,
  actualShippingCostAccountId: accountIdField,
  platformShippingSubsidyAccountId: accountIdField,
  shippingInsuranceAccountId: accountIdField,
  codFeeAccountId: accountIdField,
}).partial().passthrough();

const othersSchema = z.object({
  refundAccountId: accountIdField,
  sellerVoucherAccountId: accountIdField,
  platformVoucherAccountId: accountIdField,
  coinCashbackAccountId: accountIdField,
  withholdingTaxAccountId: accountIdField,
  roundingAccountId: accountIdField,
  notes: z.string().trim().max(2000).optional(),
}).partial().passthrough();

// PPN charged on the platform's own fees (#244). A PKP seller claims it as input
// tax, so a settlement splits each PPN-bearing fee into net fee + PPN Masukan.
const feeTaxSchema = z.object({
  feesIncludePpn: z.boolean().optional(),
  /** Effective rate included in the fee amount, e.g. 11 (12% on DPP 11/12). */
  feePpnRate: z.number().gt(0).max(20).optional(),
  inputTaxAccountId: accountIdField,
}).partial().passthrough();

export const shopMappingsBaseSchema = z.object({
  paymentMode: z.enum(['direct', 'settlement_import']).default('settlement_import'),
  vatInclusive: z.boolean().default(false),
  fees: feesSchema.optional(),
  shipping: shippingSchema.optional(),
  others: othersSchema.optional(),
  tax: feeTaxSchema.optional(),
  /** grouped: fees post to the group accounts. detailed: a fee line may name its own account. */
  feeBreakdown: z.enum(['grouped', 'detailed']).optional(),
  /** Detailed breakdown: settlement fee key → account; blank lines use their group account. */
  feeLines: z.record(z.string(), accountIdField).optional(),
  /** automatic: fees post to their accounts. manual: the user journals the platform's fees (#222). */
  feeRecording: z.enum(['automatic', 'manual']).optional(),
}).passthrough();

export const shopMappingsSchema = shopMappingsBaseSchema.superRefine((val, ctx) => {
  if (val.tax?.feesIncludePpn && !val.tax.inputTaxAccountId) {
    ctx.addIssue({ code: 'custom', path: ['tax', 'inputTaxAccountId'], message: 'Choose the input tax (PPN Masukan) account for PPN on marketplace fees.' });
  }
  for (const key of Object.keys(val.feeLines ?? {})) {
    if (!isSettlementFeeKey(key)) ctx.addIssue({ code: 'custom', path: ['feeLines', key], message: `Unknown marketplace fee ${key}.` });
  }
  if (val.paymentMode !== 'settlement_import') return;
  const required: Array<[keyof z.infer<typeof feesSchema>, string]> = [
    ['sellerDiscountAccountId', 'Seller discount account is required when using settlement import.'],
    ['shippingVarianceAccountId', 'Shipping variance account is required when using settlement import.'],
    ['platformFeeAccountId', 'Platform fee account is required when using settlement import.'],
    ['adjustmentAccountId', 'Adjustment account is required when using settlement import.'],
    ['affiliateFeeAccountId', 'Affiliate fee account is required when using settlement import.'],
  ];
  // Manual fee recording leaves the platform's fees for the user's own
  // journal, so the accounts only those fees use are optional.
  const feeOnly = new Set<string>(val.feeRecording === 'manual' ? FEE_ONLY_ACCOUNT_FIELDS : []);
  for (const [field, message] of required) {
    if (feeOnly.has(field)) continue;
    if (!val.fees?.[field]) {
      ctx.addIssue({ code: 'custom', path: ['fees', field as string], message });
    }
  }
  // Shopee and TikTok withhold PPh 22 from most payouts; settlement stops on
  // every such order until this account is chosen.
  if (!val.others?.withholdingTaxAccountId) {
    ctx.addIssue({ code: 'custom', path: ['others', 'withholdingTaxAccountId'], message: 'Withholding tax (PPh 22) account is required when using settlement import.' });
  }
});

export type ShopMappings = z.infer<typeof shopMappingsSchema>;

export const integrationInputSchema = z.object({
  organizationId: z.string().trim().min(1),
  platform: z.enum(['SHOPEE', 'TIKTOK', 'TOKOPEDIA', 'LAZADA', 'OTHER']),
  shopName: z.string().trim().min(1, 'Shop name is required'),
  customerId: z.string().trim().nullable().optional(),
  holdingAccountId: z.string().trim().nullable().optional(),
  status: z.enum(['ACTIVE', 'SYNCING', 'INACTIVE']).default('ACTIVE'),
  importStatusFilter: z.enum(['Shipped', 'Selesai', 'All']).default('Shipped'),
  itemMappings: z.record(z.string().trim(), z.string().trim()).default({}),
  mappings: shopMappingsSchema.optional(),
  salesTypeId: z.string().nullish(),
});

export const updateIntegrationInputSchema = partialInput(integrationInputSchema.omit({ organizationId: true })).extend({ mappings: shopMappingsSchema.optional() });

export const agingBucketSchema = z.object({
  current: decimalNumber,
  d1To30: decimalNumber,
  d31To60: decimalNumber,
  d61To90: decimalNumber,
  d90Plus: decimalNumber,
  totalOutstanding: decimalNumber,
});

export const customerBalanceRowSchema = z.object({
  customerId: z.string(),
  customerCode: z.string().nullable().optional(),
  customerName: z.string(),
  invoicedAmount: decimalNumber,
  paidAmount: decimalNumber,
  outstandingAmount: decimalNumber,
});

export const dashboardSummaryResponseSchema = z.object({
  organizationId: z.string(),
  cashOnHand: decimalNumber,
  invoiceReceivable: decimalNumber,
  overdueInvoiceCount: z.number().int().nonnegative(),
  overdueAmount: decimalNumber,
  aging: agingBucketSchema,
  customerBalances: z.array(customerBalanceRowSchema),
  generatedAt: z.string(),
});

export type CreateInvoiceInput = z.infer<typeof createInvoiceInputSchema>;
export type CreateInvoiceResponse = z.infer<typeof createInvoiceResponseSchema>;
export type CreateJournalEntryInput = z.infer<typeof createJournalEntryInputSchema>;
export type CreateJournalEntryResponse = z.infer<typeof createJournalEntryResponseSchema>;
export type CreateAccountInput = z.infer<typeof createAccountInputSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountInputSchema>;
export type DashboardSummaryQuery = z.infer<typeof dashboardSummaryQuerySchema>;
export type DashboardSummaryResponse = z.infer<typeof dashboardSummaryResponseSchema>;
export type DepartmentInput = z.infer<typeof departmentInputSchema>;
export type PositionInput = z.infer<typeof positionInputSchema>;
export type AccountingPeriodInput = z.infer<typeof accountingPeriodInputSchema>;
export type AccountingPeriodCloseInput = z.infer<typeof accountingPeriodCloseInputSchema>;
export type WarehouseInput = z.infer<typeof warehouseInputSchema>;
export type BillInput = z.infer<typeof billInputSchema>;
export type UpdateBillInput = z.infer<typeof updateBillInputSchema>;
export type BillImportSuggestion = z.infer<typeof billImportSuggestionSchema>;
export type BillImportLine = z.infer<typeof billImportLineSchema>;
export type BillImportReviewData = z.infer<typeof billImportReviewDataSchema>;
export type UpdateBillImportSessionInput = z.infer<typeof updateBillImportSessionInputSchema>;
export type FinalizeBillImportInput = z.infer<typeof finalizeBillImportInputSchema>;
export type PurchaseOrderInput = z.infer<typeof purchaseOrderInputSchema>;
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderInputSchema>;
export type ArPaymentInput = z.infer<typeof arPaymentInputSchema>;
export type UpdateArPaymentInput = z.infer<typeof updateArPaymentInputSchema>;
export type ApPaymentInput = z.infer<typeof apPaymentInputSchema>;
export type UpdateApPaymentInput = z.infer<typeof updateApPaymentInputSchema>;
export type SalesOrderInput = z.infer<typeof salesOrderInputSchema>;
export type UpdateSalesOrderInput = z.infer<typeof updateSalesOrderInputSchema>;
export type UpdateInvoiceHeader = z.infer<typeof updateInvoiceHeaderSchema>;
export type StockAdjustmentInput = z.infer<typeof stockAdjustmentInputSchema>;
export type UpdateStockAdjustmentInput = z.infer<typeof updateStockAdjustmentInputSchema>;
export type BankTransactionInput = z.infer<typeof bankTransactionInputSchema>;
export type UpdateBankTransactionInput = z.infer<typeof updateBankTransactionInputSchema>;
export type EmployeeInput = z.infer<typeof employeeInputSchema>;
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeInputSchema>;
export type IntegrationInput = z.infer<typeof integrationInputSchema>;
export type UpdateIntegrationInput = z.infer<typeof updateIntegrationInputSchema>;
export type MarketplaceImportLine = z.infer<typeof marketplaceImportLineSchema>;
export type MarketplaceImportOrder = z.infer<typeof marketplaceImportOrderSchema>;
export type MarketplaceImportInput = z.infer<typeof marketplaceImportInputSchema>;

// ── HR: Attendance, Leave Types, Leave Requests, Payroll Runs ────────────────

export const attendanceRecordInputSchema = z.object({
  sickCertified: z.boolean().default(false),
  organizationId: z.string().min(1),
  employeeId: z.string().min(1),
  date: isoDateString,
  status: z.enum(['PRESENT', 'ABSENT', 'SICK', 'LEAVE', 'LATE', 'HALF_DAY']).default('PRESENT'),
  checkIn: z.string().optional(),
  checkOut: z.string().optional(),
  hoursWorked: z.coerce.number().min(0).optional(),
  overtimeHours: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
});
export const updateAttendanceRecordInputSchema = partialInput(attendanceRecordInputSchema
  .omit({ organizationId: true, employeeId: true, date: true }));

export const leaveTypeInputSchema = z.object({
  isPaid: z.boolean().nullish(),
  organizationId: z.string().min(1),
  name: z.string().min(1, 'name is required'),
  category: z.enum(['ANNUAL', 'SICK', 'MATERNITY', 'PATERNITY', 'UNPAID', 'OTHER']).default('ANNUAL'),
  entitlementDays: z.coerce.number().int().min(0).default(12),
  carryOver: z.boolean().default(false),
  maxCarryDays: z.coerce.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});
export const updateLeaveTypeInputSchema = partialInput(leaveTypeInputSchema.omit({ organizationId: true }));

export const leaveRequestInputSchema = z.object({
  organizationId: z.string().min(1),
  employeeId: z.string().min(1),
  leaveTypeId: z.string().min(1),
  startDate: isoDateString,
  endDate: isoDateString,
  totalDays: z.coerce.number().int().min(1, 'totalDays must be at least 1'),
  reason: z.string().optional(),
});
export const updateLeaveRequestInputSchema = leaveRequestInputSchema
  .omit({ organizationId: true })
  .partial()
  .extend({
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']).optional(),
    reviewNote: z.string().optional(),
  });

export const payrollRunInputSchema = z.object({
  payDate: isoDateString.optional(),
  runType: z.enum(['REGULAR', 'THR', 'FINAL', 'CORRECTION']).default('REGULAR'),
  requestKey: z.string().trim().min(8).max(100).optional(),
  adjustments: z
    .array(
      z.object({
        employeeId: z.string().min(1),
        amount: decimalNumber,
        description: z.string().trim().min(1).max(300),
        recoveryAccountId: z.string().trim().min(1).optional(),
      }),
    )
    .max(10000)
    .default([]),
  organizationId: z.string().min(1),
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2000).max(2100),
  periodStart: isoDateString,
  periodEnd: isoDateString,
  notes: z.string().optional(),
});

// ── Asset Management ─────────────────────────────────────────────────────────

const depreciationMethodEnum = z.enum(['STRAIGHT_LINE', 'DECLINING_BALANCE', 'DOUBLE_DECLINING']);

export const assetCategoryInputSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string().min(1, 'name is required'),
  depreciationMethod: depreciationMethodEnum.default('STRAIGHT_LINE'),
  usefulLifeMonths: z.coerce.number().int().min(1).default(60),
  salvagePercent: z.coerce.number().min(0).max(100).default(0),
  assetAccountId: z.string().optional().nullable(),
  depExpenseAccountId: z.string().optional().nullable(),
  accumDepAccountId: z.string().optional().nullable(),
});
export const updateAssetCategoryInputSchema = partialInput(assetCategoryInputSchema.omit({ organizationId: true }));

export const assetInputSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string().min(1, 'name is required'),
  description: z.string().optional(),
  categoryId: z.string().min(1, 'categoryId is required'),
  acquisitionDate: isoDateString,
  acquisitionCost: z.coerce.number().min(0, 'acquisitionCost must be >= 0'),
  depreciationMethod: depreciationMethodEnum.default('STRAIGHT_LINE'),
  usefulLifeMonths: z.coerce.number().int().min(1).default(60),
  salvageValue: z.coerce.number().min(0).default(0),
  location: z.string().optional(),
  custodian: z.string().optional(),
  department: z.string().optional(),
  serialNumber: z.string().optional(),
  vendor: z.string().optional(),
});
export const updateAssetInputSchema = partialInput(assetInputSchema.omit({ organizationId: true }));

export const assetDisposalInputSchema = z.object({
  disposalDate: isoDateString,
  disposalAmount: z.coerce.number().min(0, 'disposalAmount must be >= 0'),
  disposalMethod: z.string().min(1, 'disposalMethod is required'),
  notes: z.string().optional(),
});

export const assetDepreciationRunInputSchema = z.object({
  month: z.coerce.number().int().min(1).max(12),
  year: z.coerce.number().int().min(2000).max(2100),
});

// Inferred types
export type AttendanceRecordInput = z.infer<typeof attendanceRecordInputSchema>;
export type UpdateAttendanceRecordInput = z.infer<typeof updateAttendanceRecordInputSchema>;
export type LeaveTypeInput = z.infer<typeof leaveTypeInputSchema>;
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeInputSchema>;
export type LeaveRequestInput = z.infer<typeof leaveRequestInputSchema>;
export type UpdateLeaveRequestInput = z.infer<typeof updateLeaveRequestInputSchema>;
export type PayrollRunInput = z.infer<typeof payrollRunInputSchema>;
export type AssetCategoryInput = z.infer<typeof assetCategoryInputSchema>;
export type UpdateAssetCategoryInput = z.infer<typeof updateAssetCategoryInputSchema>;
export type AssetInput = z.infer<typeof assetInputSchema>;
export type UpdateAssetInput = z.infer<typeof updateAssetInputSchema>;
export type AssetDisposalInput = z.infer<typeof assetDisposalInputSchema>;
export type AssetDepreciationRunInput = z.infer<typeof assetDepreciationRunInputSchema>;

// ── Backup & Restore ──────────────────────────────────────────────────────────

const folderDestinationSchema = z.object({
  label: z.string().trim().min(1),
  path: z.string().trim().min(1),
  enabled: z.boolean(),
});

export const updateBackupSettingsInputSchema = z.object({
  offsiteTarget: z.enum(['S3', 'LINUX_M8']).optional(),
  enabled: z.boolean().optional(),
  frequency: z.enum(['DAILY', 'TWICE_DAILY', 'WEEKLY']).optional(),
  times: z.array(z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/)).optional(),
  retentionDailyCount: z.number().int().min(1).max(365).optional(),
  retentionMonthlyCount: z.number().int().min(0).max(120).optional(),
  canonicalDir: z.string().trim().min(1).nullable().optional(),
  folderDestinations: z.array(folderDestinationSchema).optional(),
  downloadEnabled: z.boolean().optional(),
  pgToolsPathOverride: z.string().trim().min(1).nullable().optional(),
});

export const restoreBackupInputSchema = z.object({
  confirm: z.literal('RESTORE'),
});

export type UpdateBackupSettingsInput = z.infer<typeof updateBackupSettingsInputSchema>;
export type RestoreBackupInput = z.infer<typeof restoreBackupInputSchema>;

// ── RBAC: Roles ───────────────────────────────────────────────────────────────

export const permissionRowSchema = z.object({
  moduleKey: z.string().min(1),
  canView: z.boolean().optional(),
  canCreate: z.boolean().optional(),
  canEdit: z.boolean().optional(),
  canDelete: z.boolean().optional(),
  canApprove: z.boolean().optional(),
});

export const createRoleInputSchema = z.object({
  name: z.string().trim().min(1, 'Role name is required').max(60),
  roleType: z.enum(['ADMIN', 'ACCOUNTANT', 'VIEWER', 'CUSTOM']).optional(),
  invoiceAccessScope: z.enum(['ALL', 'OWN']).optional(),
  isActive: z.boolean().optional(),
  allowedDays: z.array(z.enum(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])).nullable().optional(),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  permissions: z.array(permissionRowSchema).optional(),
});

export const updateRoleInputSchema = partialInput(createRoleInputSchema);

export const assignUserRoleInputSchema = z.object({ roleId: z.string().min(1) });

export const createUserInputSchema = z.object({
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  roleId: z.string().min(1),
  password: passwordSchema.optional(),
});

export type PermissionRow = z.infer<typeof permissionRowSchema>;
export type CreateRoleInput = z.infer<typeof createRoleInputSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleInputSchema>;
export type AssignUserRoleInput = z.infer<typeof assignUserRoleInputSchema>;
export type CreateUserInput = z.infer<typeof createUserInputSchema>;

/* ------------------------------------------------------------------ */
/* POS (retail) schemas                                                */
/* ------------------------------------------------------------------ */

export const modifierOptionInputSchema = z.object({
  name: z.string().min(1),
  priceDelta: z.number().default(0),
  itemId: z.string().nullish(),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

export const modifierGroupInputSchema = z.object({
  organizationId: z.string(),
  name: z.string().min(1),
  selectionType: z.enum(['SINGLE', 'MULTI']).default('SINGLE'),
  isRequired: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
  options: z.array(modifierOptionInputSchema).default([]),
});

export const salesTypeInputSchema = z.object({
  organizationId: z.string(),
  name: z.string().min(1),
  channel: z.enum(['OFFLINE', 'ONLINE']).default('OFFLINE'),
  serviceChargePct: z.number().min(0).max(100).default(0),
  chargeAccountId: z.string().nullish(),
  taxable: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

export const modifierAttachmentInputSchema = z
  .object({
    organizationId: z.string(),
    groupId: z.string(),
    itemId: z.string().nullish(),
    itemCategoryId: z.string().nullish(),
  })
  .refine((v) => !!v.itemId !== !!v.itemCategoryId, {
    message: 'Attach to exactly one of itemId or itemCategoryId',
  });

export const selectedModifierSchema = z.object({
  groupId: z.string(),
  groupName: z.string(),
  optionId: z.string(),
  optionName: z.string(),
  priceDelta: z.number(),
  itemId: z.string().nullish(),
});

export const posSaleLineSchema = z.object({
  itemId: z.string().trim().min(1),
  description: z.string().trim().min(1),
  quantity: positiveDecimal.refine((n) => n > 0, 'Quantity must be > 0'),
  price: positiveDecimal,
  discountPct: positiveDecimal.max(100).default(0),
  performedById: z.string().trim().min(1).nullish(),
  modifiers: z.array(selectedModifierSchema).optional(),
});

export const posTenderSchema = z.object({
  method: z.literal('CASH'),
  amount: positiveDecimal,
  reference: z.string().trim().optional(),
});

export const createPosSaleSchema = z.object({
  clientSaleId: z.string().trim().min(1),
  registerId: z.string().trim().min(1),
  shiftId: z.string().trim().min(1),
  salesTypeId: z.string().nullish(),
  lines: z.array(posSaleLineSchema).min(1, 'At least one line required'),
  tenders: z.array(posTenderSchema).min(1, 'At least one tender required'),
});

export const openPosShiftSchema = z.object({
  registerId: z.string().trim().min(1),
  openingFloat: positiveDecimal,
  clientShiftId: z.string().trim().optional(),
});

export const putPosTargetsSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM'),
  targets: z.array(z.object({
    employeeId: z.string().trim().min(1),
    targetAmount: z.number().nonnegative().nullable(),
  })),
});

export const closePosShiftSchema = z.object({
  countedCash: positiveDecimal,
});

export const createPosRegisterSchema = z.object({
  code: z.string().trim().min(1),
  name: z.string().trim().min(1),
  warehouseId: z.string().trim().optional(),
  cashAccountId: z.string().trim().optional(),
  defaultSalesTypeId: z.string().nullish(),
});
export const settlementImportInputSchema = z.object({
  orders: z.array(z.object({
    orderId: z.string().trim().min(1),
    settlementDate: isoDateString.refine(value => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
    }, 'Expected a valid calendar date').optional(),
    netReleased: exactDecimalInput,
    charges: z.record(z.string(), exactDecimalInput).default({}),
    refundOnly: z.boolean().optional(),
    refundCreditNoteNumbers: z.array(z.string().trim().min(1)).optional(),
    requireMappedCharges: z.boolean().optional(),
  }).refine(order => order.refundOnly || !!order.settlementDate, { message: 'Actual settlement date is required', path: ['settlementDate'] })).min(1),
});
export type SettlementImportInput = z.infer<typeof settlementImportInputSchema>;

// ---------------------------------------------------------------------------
// Credit notes (AR) / Debit notes (AP)
//
// Whitelist the client-settable columns so a request body can never inject a
// server-controlled field (number, organizationId, journalEntryId, postedAt,
// status on create, timestamps). zod strips unknown keys on parse, so the
// handler must build its Prisma `data` from `parsed.data`, not the raw body.
// No `.default()` is used here: defaults would re-appear on a partial PUT and
// silently overwrite columns the caller never sent. The routes keep applying
// their own defaults (taxRate ?? 11, unit || 'PCS', etc.).
// ---------------------------------------------------------------------------
const paymentMethodEnum = z.enum(['BANK_TRANSFER', 'CHECK', 'CREDIT_CARD', 'CASH', 'OTHER']);
const noteStatusEnum = z.enum(['DRAFT', 'APPLIED', 'VOID', 'PENDING_APPROVAL']);

const creditNoteBaseSchema = z.object({
  customerId: z.string().trim().min(1, 'Customer is required'),
  salesReturnId: z.string().trim().nullish(),
  sourceInvoiceId: z.string().trim().nullish(),
  date: isoDateString,
  settlementType: z.enum(['APPLY_TO_INVOICE', 'REFUND']).optional(),
  settlementRef: z.string().trim().nullish(),
  refundBankAccountId: z.string().trim().nullish(),
  refundMethod: paymentMethodEnum.nullish(),
  arAccountId: z.string().trim().nullish(),
  returnAccountId: z.string().trim().nullish(),
  taxAccountId: z.string().trim().nullish(),
  settlementAccountId: z.string().trim().nullish(),
  applyTax: z.boolean().optional(),
  amount: exactDecimalInput,
  taxAmount: exactDecimalInput.optional(),
  note: z.string().trim().nullish(),
});

export const createCreditNoteInputSchema = creditNoteBaseSchema;
export const updateCreditNoteInputSchema = creditNoteBaseSchema
  .partial()
  .extend({ status: noteStatusEnum.optional() });

const debitNoteBaseSchema = z.object({
  vendorId: z.string().trim().min(1, 'Vendor is required'),
  purchaseReturnId: z.string().trim().nullish(),
  sourceBillId: z.string().trim().nullish(),
  date: isoDateString,
  settlementType: z.enum(['APPLY_TO_BILL', 'REFUND_FROM_VENDOR']).optional(),
  settlementRef: z.string().trim().nullish(),
  refundBankAccountId: z.string().trim().nullish(),
  refundMethod: paymentMethodEnum.nullish(),
  settlementAccountId: z.string().trim().nullish(),
  apAccountId: z.string().trim().nullish(),
  returnAccountId: z.string().trim().nullish(),
  taxAccountId: z.string().trim().nullish(),
  applyTax: z.boolean().optional(),
  amount: exactDecimalInput,
  taxAmount: exactDecimalInput.optional(),
  note: z.string().trim().nullish(),
});

export const createDebitNoteInputSchema = debitNoteBaseSchema;
export const updateDebitNoteInputSchema = debitNoteBaseSchema
  .partial()
  .extend({ status: noteStatusEnum.optional() });

// ---------------------------------------------------------------------------
// Sales returns (AR) / Purchase returns (AP) — header + lines.
// ---------------------------------------------------------------------------
const returnStatusEnum = z.enum([
  'DRAFT', 'APPROVED', 'PENDING_CREDIT_NOTE', 'PENDING_DEBIT_NOTE', 'APPLIED', 'VOID', 'PENDING_APPROVAL',
]);

const salesReturnLineInputSchema = z.object({
  sourceInvoiceLineId: z.string().trim().min(1).nullish(),
  goodsReceived: z.boolean().optional(),
  itemId: z.string().trim().nullish(),
  itemName: z.string().trim().nullish(),
  description: z.string().trim().nullish(),
  qtySold: decimalNumber.optional(),
  qtyReturn: ledgerAmountInput.optional(),
  unit: z.string().trim().optional(),
  price: decimalNumber.optional(),
  lineTotal: decimalNumber.optional(),
});
const salesReturnBaseSchema = z.object({
  customerId: z.string().trim().min(1, 'Customer is required'),
  invoiceId: z.string().trim().min(1, 'Invoice is required'),
  returnDate: isoDateString,
  warehouseId: z.string().trim().nullish(),
  arAccountId: z.string().trim().nullish(),
  returnAccountId: z.string().trim().nullish(),
  taxAccountId: z.string().trim().nullish(),
  applyTax: z.boolean().optional(),
  taxIncluded: z.boolean().optional(),
  taxRate: decimalNumber.optional(),
  subtotal: decimalNumber.optional(),
  taxAmount: decimalNumber.optional(),
  totalAmount: decimalNumber.optional(),
  expectedValuation: z.object({ totalAmount: exactDecimalInput, taxAmount: exactDecimalInput }).optional(),
  reason: z.string().trim().nullish(),
  notes: z.string().trim().nullish(),
  status: returnStatusEnum.optional(),
  lines: z.array(salesReturnLineInputSchema).optional(),
});

export const createSalesReturnInputSchema = salesReturnBaseSchema;
export const updateSalesReturnInputSchema = salesReturnBaseSchema.partial();
export const previewSalesReturnInputSchema = salesReturnBaseSchema.pick({ customerId: true, invoiceId: true, lines: true })
  .extend({ returnId: z.string().trim().min(1).optional() });

const purchaseReturnLineInputSchema = z.object({
  lineKey: z.string().trim().nullish(),
  itemId: z.string().trim().nullish(),
  description: z.string().trim().nullish(),
  qtyPurchased: ledgerAmountInput.optional(),
  qtyReturn: ledgerAmountInput.optional(),
  unit: z.string().trim().optional(),
  price: ledgerAmountInput.optional(),
  lineTotal: decimalNumber.optional(),
});

const purchaseReturnBaseSchema = z.object({
  vendorId: z.string().trim().min(1, 'Vendor is required'),
  billId: z.string().trim().min(1, 'Bill is required'),
  returnDate: isoDateString,
  warehouseId: z.string().trim().nullish(),
  apAccountId: z.string().trim().nullish(),
  returnAccountId: z.string().trim().nullish(),
  taxAccountId: z.string().trim().nullish(),
  applyTax: z.boolean().optional(),
  taxIncluded: z.boolean().optional(),
  taxRate: ledgerAmountInput.optional(),
  subtotal: decimalNumber.optional(),
  taxAmount: decimalNumber.optional(),
  totalAmount: decimalNumber.optional(),
  expectedValuation: z.object({ totalAmount: exactDecimalInput, taxAmount: exactDecimalInput }).optional(),
  reason: z.string().trim().nullish(),
  notes: z.string().trim().nullish(),
  status: returnStatusEnum.optional(),
  lines: z.array(purchaseReturnLineInputSchema).optional(),
});

export const createPurchaseReturnInputSchema = purchaseReturnBaseSchema;
export const updatePurchaseReturnInputSchema = purchaseReturnBaseSchema.partial();
export const previewPurchaseReturnInputSchema = purchaseReturnBaseSchema.pick({
  vendorId: true, billId: true, applyTax: true, taxIncluded: true, taxRate: true, lines: true,
}).extend({ returnId: z.string().trim().min(1).optional() });
