import type { TransactionDatePolicy } from '../../lib/transaction-date-policy';
// ── Generic API response shapes ───────────────────────────────────────────────

/** Paginated list returned by listResponse() endpoints. */
export interface ListResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
}

// ── Raw API shapes ────────────────────────────────────────────────────────────
// These represent what the server actually sends before normalization.
// Fields are optional/loose because API shape can diverge between versions.

export interface RawCustomer {
  id: string;
  code?: string;
  name?: string;
  email?: string;
  phone?: string;
  status?: string;
  category?: { name?: string } | string | null;
  balance?: number | string | null;
  openingBalance?: number | string | null;
  defaultDiscount?: number | string | null;
  paymentTermsDays?: number | string | null;
  paymentTerms?: number | string | null;
  creditLimit?: number | string | null;
  npwp?: string | null;
  useCategoryDefaults?: boolean | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
  shippingSameAsBilling?: boolean | null;
}

export interface RawInvoiceLine {
  taxable?: boolean | null;
  id?: string | null;
  itemId?: string | null;
  code?: string | null;
  description?: string | null;
  itemName?: string | null;
  price?: number | string | null;
  quantity?: number | string | null;
  unit?: string | null;
  lineSubtotal?: number | string | null;
  discountPct?: number | string | null;
  [key: string]: unknown;
}

export interface RawInvoice {
  id: string;
  number?: string | null;
  customerId?: string | null;
  warehouseId?: string | null;
  customer?: { name?: string; code?: string; email?: string | null } | null;
  invoiceType?: string | null;
  salesTypeId?: string | null;
  issueDate?: string | null;
  dueDate?: string | null;
  shippingDate?: string | null;
  status?: string | null;
  totalAmount?: number | string | null;
  subtotal?: number | string | null;
  taxAmount?: number | string | null;
  taxEnabled?: boolean | null;
  taxInclusive?: boolean | null;
  taxRate?: number | string | null;
  discountAmount?: number | string | null;
  discountPct?: number | string | null;
  email?: string | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
  shippingCarrier?: string | null;
  trackingNumber?: string | null;
  notes?: string | null;
  poNumber?: string | null;
  currency?: string | null;
  createdById?: string | null;
  createdBy?: { id?: string; fullName?: string } | null;
  lines?: RawInvoiceLine[] | null;
  charges?: RawDocumentCharge[] | null;
}

export interface RawDocumentCharge {
  id?: string | null;
  label?: string | null;
  accountId?: string | null;
  amount?: number | string | null;
  taxRate?: number | string | null;
}

export interface DocumentCharge {
  id?: string;
  label: string;
  accountId: string;
  amount: number;
  taxRate: number;
}

export interface SavedPaymentAllocation {
  invoiceId?: string;
  billId?: string;
  amountApplied: number | string;
  discountAmount: number | string;
  penaltyAmount: number | string;
}

export interface RawARPayment {
  allocations?: SavedPaymentAllocation[];
  reference?: string | null;
  bankAccountId?: string | null;
  id: string;
  number?: string | null;
  customerId?: string | null;
  customer?: { name?: string } | null;
  date?: string | null;
  method?: string | null;
  totalAmount?: number | string | null;
  status?: string | null;
  invoiceId?: string | null;
  bankId?: string | null;
  depositAccountId?: string | null;
  arAccountId?: string | null;
  discountAccountId?: string | null;
  penaltyAccountId?: string | null;
}

export interface RawSalesOrderItem {
  id?: string;
  productId?: string | null;
  code?: string | null;
  description?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
  price?: number | string | null;
  discount?: number | string | null;
}

export interface RawSalesOrder {
  id: string;
  number?: string | null;
  customerName?: string | null;
  customerId?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  status?: string | null;
  notes?: string | null;
  invoiceId?: string | null;
  items?: RawSalesOrderItem[] | null;
}

export interface RawVendor {
  id: string;
  code?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  categoryId?: string | null;
  vendorCategory?: { id?: string; name?: string; code?: string } | null;
  category?: string | null;
  paymentTerms?: string | null;
  npwp?: string | null;
  defaultApAccountId?: string | null;
  status?: string | null;
  balance?: number | string | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
}

export interface RawVendorCategory {
  id: string;
  name?: string | null;
  code?: string | null;
  defaultPaymentTerms?: string | null;
  defaultApAccountId?: string | null;
  description?: string | null;
  isActive?: boolean | null;
  _count?: { vendors?: number } | null;
}

export interface RawBillLine {
  id?: string | null;
  itemId?: string | null;
  accountId?: string | null;
  description?: string | null;
  unit?: string | null;
  price?: number | string | null;
  quantity?: number | string | null;
  lineTotal?: number | string | null;
  [key: string]: unknown;
}

export interface RawBillAttachment {
  id: string;
  fileName?: string | null;
  fileSizeKb?: number | string | null;
  mimeType?: string | null;
  storageKey?: string | null;
  uploadedAt?: string | null;
}

export interface RawBill {
  receiptPostingJournalId?: string | null;
  charges?: Record<string, unknown>[];
  vendorInvoiceNo?: string | null;
  taxable?: boolean;
  taxInclusive?: boolean;
  withholdingRate?: number | string | null;
  id: string;
  number?: string | null;
  vendorId?: string | null;
  vendor?: { name?: string; code?: string } | null;
  issueDate?: string | null;
  dueDate?: string | null;
  status?: string | null;
  totalAmount?: number | string | null;
  subtotal?: number | string | null;
  taxAmount?: number | string | null;
  apAccountId?: string | null;
  taxRate?: number | string | null;
  poNumber?: string | null;
  notes?: string | null;
  lines?: RawBillLine[] | null;
  attachments?: RawBillAttachment[] | null;
}

export interface RawAPPayment {
  allocations?: SavedPaymentAllocation[];
  reference?: string | null;
  bankAccountId?: string | null;
  cashAccountId?: string | null;
  id: string;
  number?: string | null;
  vendorId?: string | null;
  vendor?: { name?: string } | null;
  date?: string | null;
  method?: string | null;
  totalAmount?: number | string | null;
  status?: string | null;
  billId?: string | null;
  bankId?: string | null;
  depositAccountId?: string | null;
  apAccountId?: string | null;
  discountAccountId?: string | null;
  penaltyAccountId?: string | null;
}

export interface RawPOLine {
  price?: number | string | null;
  quantity?: number | string | null;
  lineTotal?: number | string | null;
  [key: string]: unknown;
}

export interface RawPurchaseOrder {
  id: string;
  number?: string | null;
  vendorId?: string | null;
  vendor?: { name?: string; code?: string } | null;
  date?: string | null;
  expectedDate?: string | null;
  autoCloseEnabled?: boolean;
  autoCloseDays?: number;
  autoClosedAt?: string | null;
  reopenedAt?: string | null;
  status?: string | null;
  totalAmount?: number | string | null;
  notes?: string | null;
  lines?: RawPOLine[] | null;
}

export interface PrintOptions {
  showLogo: boolean;
  showLetterhead: boolean;
  accentColor: string;
  density: 'compact' | 'comfortable' | 'spacious';
  defaultPaperSize: 'A4' | 'A5';
  showUnitColumn: boolean;
  showDiscountColumn: boolean;
  footerText: string;
  termsText: string;
  showSignature: boolean;
  signatureLabel: string;
  signerName: string;
  showTerbilang: boolean;
  showBankDetails: boolean;
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  paymentNote: string;
}

export const DEFAULT_PRINT_OPTIONS: PrintOptions = {
  showLogo: true,
  showLetterhead: false,
  accentColor: '#111827',
  density: 'comfortable',
  defaultPaperSize: 'A4',
  showUnitColumn: true,
  showDiscountColumn: false,
  footerText: '',
  termsText: '',
  showSignature: false,
  signatureLabel: '',
  signerName: '',
  showTerbilang: true,
  showBankDetails: true,
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  paymentNote: '',
};

export interface ApprovalRequirementsMap {
  ar_sales_orders: boolean;
  ar_invoices: boolean;
  ar_payments: boolean;
  ar_credits: boolean;
  ap_pos: boolean;
  ap_bills: boolean;
  ap_payments: boolean;
  ap_debits: boolean;
  inv_adj: boolean;
  hr_payroll: boolean;
}

export interface RawOrganizationSettings {
  id: string;
  legalName?: string | null;
  printSettings?: Partial<PrintOptions> | null;
  displayName?: string | null;
  npwp?: string | null;
  isPkp?: boolean | null;
  baseCurrency?: string | null;
  timezone?: string | null;
  locale?: string | null;
  address?: string | null;
  phone?: string | null;
  companyEmail?: string | null;
  logoUrl?: string | null;
  fiscalYearStart?: string | null;
  costingMethod?: 'FIFO' | 'WEIGHTED_AVERAGE' | null;
  costingMethodSetAt?: string | null;
  costingMethodSetById?: string | null;
  costingMethodEffectiveDate?: string | null;
  accountDefaults?: Record<string, string> | null;
  approvalRequirements?: Partial<ApprovalRequirementsMap> | null;
  requireDistinctApproverForAdmins?: boolean | null;
  defaultCreditLimit?: number | null;
  defaultPaymentTerms?: number | null;
  enforceCreditLimit?: boolean | null;
  taxEnabled?: boolean | null;
  taxDefaultRate?: number | null;
  taxInclusiveByDefault?: boolean | null;
  financeEmail?: string | null;
  invoiceReminders?: boolean | null;
  paymentAlerts?: boolean | null;
  dailySummary?: boolean | null;
  features?: Record<string, boolean> | null;
  documentNumbering?: Record<string, { prefix?: string; resetPeriod?: string; seqLength?: number }> | null;
  salesPolicy?: { blockSellBelowCost?: boolean; requireSalesOrder?: boolean } | null;
  purchasePolicy?: { autoCloseEnabled?: boolean; autoCloseDays?: number; allowAutoCloseOverride?: boolean } | null;
  transactionDatePolicy?: unknown;
}

export type ShopPaymentMode = 'direct' | 'settlement_import';

export interface ShopFeesMapping {
  sellerDiscountAccountId?: string | null;
  shippingVarianceAccountId?: string | null;
  platformFeeAccountId?: string | null;
  adjustmentAccountId?: string | null;
  affiliateFeeAccountId?: string | null;
  advertisingFeeAccountId?: string | null;
  growthXtraAccountId?: string | null;
  freeShippingXtraAccountId?: string | null;
  otherPlatformFeeAccountId?: string | null;
}

export interface ShopShippingMapping {
  buyerShippingRevenueAccountId?: string | null;
  actualShippingCostAccountId?: string | null;
  platformShippingSubsidyAccountId?: string | null;
  shippingInsuranceAccountId?: string | null;
  codFeeAccountId?: string | null;
}

export interface ShopOthersMapping {
  refundAccountId?: string | null;
  sellerVoucherAccountId?: string | null;
  platformVoucherAccountId?: string | null;
  coinCashbackAccountId?: string | null;
  withholdingTaxAccountId?: string | null;
  roundingAccountId?: string | null;
  notes?: string;
}

export interface ShopFeeTaxMapping {
  /** Marketplace fees include PPN that the seller claims as input tax (#244). */
  feesIncludePpn?: boolean;
  /** Effective PPN rate inside the fee amount; defaults to 11. */
  feePpnRate?: number;
  inputTaxAccountId?: string | null;
}

export interface ShopMappings {
  paymentMode: ShopPaymentMode;
  vatInclusive: boolean;
  fees?: ShopFeesMapping;
  shipping?: ShopShippingMapping;
  others?: ShopOthersMapping;
  tax?: ShopFeeTaxMapping;
  /** grouped: fees post to the group accounts. detailed: each fee line may name its own account. */
  feeBreakdown?: 'grouped' | 'detailed';
  /** Detailed breakdown: settlement fee key → account; blank lines use their group account. */
  feeLines?: Record<string, string | null>;
  /** automatic: fees post to their accounts. manual: the user journals the platform's fees (#222). */
  feeRecording?: 'automatic' | 'manual';
}

export interface RawEcommerceConnection {
  id: string;
  platform?: string | null;
  shopName?: string | null;
  customerId?: string | null;
  customer?: { id?: string; name?: string } | null;
  holdingAccountId?: string | null;
  holdingAccount?: { id?: string; name?: string } | null;
  status?: string | null;
  importStatusFilter?: string | null;
  salesTypeId?: string | null;
  itemMappings?: Record<string, string> | null;
  mappings?: ShopMappings | null;
}

export interface RawBillImportSuggestion {
  id: string;
  label?: string | null;
  confidence?: number | string | null;
  reason?: string | null;
}

export interface RawBillImportLine {
  lineNo?: number | null;
  rawText?: string | null;
  supplierLabel?: string | null;
  supplierSku?: string | null;
  description?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
  price?: number | string | null;
  lineTotal?: number | string | null;
  itemId?: string | null;
  accountId?: string | null;
  itemSuggestion?: RawBillImportSuggestion | null;
  reviewStatus?: 'matched' | 'needs_review' | null;
}

export interface RawBillImportReviewData {
  vendorId?: string | null;
  vendorSuggestion?: RawBillImportSuggestion | null;
  issueDate?: string | null;
  dueDate?: string | null;
  taxRate?: number | string | null;
  taxAmount?: number | string | null;
  subtotal?: number | string | null;
  totalAmount?: number | string | null;
  notes?: string | null;
  lines?: RawBillImportLine[] | null;
  needsReviewCount?: number | null;
  readyToImport?: boolean | null;
}

export interface RawBillImportSession {
  id: string;
  sourceFileName?: string | null;
  sourceMimeType?: string | null;
  sourceFileSizeKb?: number | string | null;
  sourceStorageKey?: string | null;
  sourceText?: string | null;
  extractionStatus?: string | null;
  reviewStatus?: string | null;
  vendorId?: string | null;
  vendorConfidence?: number | string | null;
  vendorMatchReason?: string | null;
  extractedData?: Record<string, unknown> | null;
  normalizedData?: RawBillImportReviewData | null;
  vendor?: { id?: string; name?: string; code?: string } | null;
  createdBill?: { id?: string; number?: string; status?: string } | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

// ── Normalized frontend types ─────────────────────────────────────────────────

export type CustomerStatus = 'Active' | 'Inactive';
export type InvoiceStatus  = 'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Void';
export type PaymentStatus  = 'Draft' | 'Processing' | 'Completed' | 'Void';
export type VendorStatus = 'Active' | 'Inactive';
export type BillStatus     = 'Draft' | 'Unpaid' | 'Pending' | 'Paid' | 'Overdue' | 'Void';
export type POStatus       = 'Draft' | 'Pending Approval' | 'Approved' | 'Billed' | 'Closed' | 'Cancelled';
export type SOStatus       = 'draft' | 'confirmed' | 'closed' | 'cancelled';
export type InventoryCostingMethod = 'FIFO' | 'WEIGHTED_AVERAGE';
export type EcommercePlatform = 'Shopee' | 'TikTok' | 'Tokopedia' | 'Lazada' | 'Other';
export type ConnectionStatus = 'Active' | 'Syncing' | 'Inactive';
export type ImportStatusFilter = 'Shipped' | 'Selesai' | 'All';

export interface OrganizationSettings {
  id: string;
  legalName: string;
  displayName: string;
  npwp: string;
  isPkp: boolean;
  baseCurrency: string;
  timezone: string;
  locale: string;
  address: string;
  phone: string;
  companyEmail: string;
  logoUrl: string;
  printSettings: PrintOptions;
  fiscalYearStart: string;
  costingMethod: InventoryCostingMethod | '';
  costingMethodSetAt: string;
  costingMethodSetById: string;
  costingMethodEffectiveDate: string;
  accountDefaults: Record<string, string>;
  needsInventoryValuationSetup: boolean;
  approvalRequirements: ApprovalRequirementsMap;
  requireDistinctApproverForAdmins: boolean;
  defaultCreditLimit: number;
  defaultPaymentTerms: number;
  enforceCreditLimit: boolean;
  taxEnabled: boolean;
  taxDefaultRate: number;
  taxInclusiveByDefault: boolean;
  financeEmail: string;
  invoiceReminders: boolean;
  paymentAlerts: boolean;
  dailySummary: boolean;
  features: Record<string, boolean>;
  documentNumbering: Record<string, { prefix: string; resetPeriod: string; seqLength: number }>;
  salesPolicy: { blockSellBelowCost: boolean; requireSalesOrder: boolean };
  purchasePolicy: { autoCloseEnabled: boolean; autoCloseDays: number; allowAutoCloseOverride: boolean };
  transactionDatePolicy: TransactionDatePolicy;
}

export interface EcommerceConnection {
  id: string;
  platform: EcommercePlatform;
  name: string;
  customerId: string;
  customer: string;
  customerName: string;
  holdingAccountId: string;
  holdingAccount: string;
  holdingAccountName: string;
  status: ConnectionStatus;
  importStatusFilter: ImportStatusFilter;
  salesTypeId: string | null;
  itemMappings: Record<string, string>;
  mappings: ShopMappings | null;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  status: CustomerStatus;
  category: string;
  balance: number;
  defaultDiscount: number;
  paymentTerms: number;
  creditLimit: number;
  npwp: string;
  useCategoryDefaults: boolean;
  billingAddress: string;
  shippingAddress: string;
  shippingSameAsBilling: boolean;
}

export interface InvoiceLine {
  taxable?: boolean | null;
  id?: string;
  itemId?: string;
  code?: string;
  description?: string;
  itemName?: string;
  price: number;
  quantity: number;
  unit?: string;
  lineSubtotal: number;
  discountPct: number;
  discount?: number;
  [key: string]: unknown;
}

export interface Invoice {
  id: string;
  number: string;
  customerId: string;
  warehouseId?: string | null;
  customerName: string;
  customerCode: string;
  /** The customer record's email, used as the default recipient when emailing. */
  customerEmail?: string;
  invoiceType?: string;
  salesTypeId?: string | null;
  issueDate: string;
  /** Alias for issueDate — kept for date-range filter compatibility. */
  date: string;
  dueDate: string;
  shippingDate?: string;
  status: InvoiceStatus;
  amount: number;
  totalAmount: number;
  subtotal: number;
  taxAmount: number;
  taxEnabled?: boolean;
  taxInclusive?: boolean;
  taxRate?: number;
  discountAmount: number;
  discountPct?: number;
  email?: string;
  billingAddress?: string;
  shippingAddress?: string;
  shippingCarrier?: string;
  trackingNumber?: string;
  notes: string;
  poNumber: string;
  currency: string;
  createdById: string;
  createdByName: string;
  lines: InvoiceLine[];
  items?: InvoiceLine[];
  charges?: DocumentCharge[];
}

export interface ARPayment {
  allocations?: SavedPaymentAllocation[];
  reference?: string;
  /** Display ID — uses ARP number if available, falls back to DB id. */
  id: string;
  /** DB primary key for mutations. */
  _id: string;
  number: string;
  customerId: string;
  customerName: string;
  date: string;
  method: string;
  amount: number;
  totalAmount: number;
  status: PaymentStatus;
  invoiceId: string;
  bankId: string;
  depositAccountId?: string;
  arAccountId?: string;
  discountAccountId?: string;
  penaltyAccountId?: string;
}

export interface SalesOrderItem {
  id?: string;
  productId: string;
  code: string;
  description?: string;
  quantity: number;
  unit: string;
  price: number;
  discount: number;
}

export interface SalesOrder {
  id: string;
  number: string;
  customerName?: string;
  customerId: string;
  issueDate: string;
  expiryDate: string;
  status: SOStatus;
  notes: string;
  invoiceId: string | null;
  items: SalesOrderItem[];
}

export interface Vendor {
  id: string;
  code: string;
  name: string;
  email: string;
  phone: string;
  categoryId: string;
  category: string;
  categoryCode: string;
  paymentTerms: string;
  npwp: string;
  defaultApAccountId: string;
  status: VendorStatus;
  balance: number;
  billingAddress: string;
  shippingAddress: string;
}

export interface VendorCategory {
  id: string;
  name: string;
  code: string;
  defaultPaymentTerms: string;
  defaultApAccountId: string;
  description: string;
  isActive: boolean;
  vendorCount: number;
}

export interface BillLine {
  taxable?: boolean | null;
  id?: string;
  itemId?: string;
  accountId?: string;
  description?: string;
  unit?: string;
  price: number;
  quantity: number;
  lineTotal: number;
  [key: string]: unknown;
}

export interface BillAttachment {
  id: string;
  fileName: string;
  fileSizeKb: number;
  mimeType: string;
  storageKey: string;
  uploadedAt: string;
}

export interface Bill {
  receiptPostingJournalId?: string | null;
  charges?: Record<string, unknown>[];
  vendorInvoiceNo?: string;
  taxable?: boolean;
  taxInclusive?: boolean;
  withholdingRate?: number;
  /** Display ID — uses BILL number if available. */
  id: string;
  /** DB primary key for mutations. */
  _id: string;
  number: string;
  vendorId: string;
  /** Alias for vendorName — kept for Bills.jsx column compatibility. */
  vendor: string;
  vendorName: string;
  vendorCode: string;
  date: string;
  issueDate: string;
  due: string;
  dueDate: string;
  status: BillStatus;
  amount: number;
  totalAmount: number;
  subtotal: number;
  taxAmount: number;
  apAccountId: string;
  taxRate: number;
  poNumber: string;
  notes: string;
  lines: BillLine[];
  attachments?: BillAttachment[];
}

export interface BillImportSuggestion {
  id: string;
  label: string;
  confidence: number;
  reason: string;
}

export interface BillImportLine {
  lineNo: number;
  rawText: string;
  supplierLabel: string;
  supplierSku: string;
  description: string;
  quantity: number;
  unit: string;
  price: number;
  lineTotal: number;
  itemId: string;
  accountId: string;
  itemSuggestion: BillImportSuggestion | null;
  reviewStatus: 'matched' | 'needs_review';
}

export interface BillImportReviewData {
  vendorId: string;
  vendorSuggestion: BillImportSuggestion | null;
  issueDate: string;
  dueDate: string;
  taxRate: number;
  taxAmount: number;
  subtotal: number;
  totalAmount: number;
  notes: string;
  lines: BillImportLine[];
  needsReviewCount: number;
  readyToImport: boolean;
}

export interface BillImportSession {
  id: string;
  sourceFileName: string;
  sourceMimeType: string;
  sourceFileSizeKb: number;
  sourceStorageKey: string;
  sourceText: string;
  extractionStatus: string;
  reviewStatus: string;
  vendorId: string;
  vendorConfidence: number;
  vendorMatchReason: string;
  extractedData: Record<string, unknown> | null;
  normalizedData: BillImportReviewData | null;
  vendor: { id: string; name: string; code: string | undefined } | null;
  createdBill: { id: string; number: string; status: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface APPayment {
  allocations?: SavedPaymentAllocation[];
  reference?: string;
  cashAccountId?: string;
  id: string;
  _id: string;
  number: string;
  vendorId: string;
  vendorName: string;
  date: string;
  method: string;
  amount: number;
  totalAmount: number;
  status: PaymentStatus;
  billId: string;
  bankId: string;
  depositAccountId?: string;
  apAccountId?: string;
  discountAccountId?: string;
  penaltyAccountId?: string;
}

export interface POLine {
  price: number;
  quantity: number;
  lineTotal: number;
  [key: string]: unknown;
}

export interface PurchaseOrder {
  id: string;
  _id: string;
  number: string;
  vendorId: string;
  vendorName: string;
  vendorCode: string;
  date: string;
  expectedDate: string;
  autoCloseEnabled?: boolean;
  autoCloseDays?: number;
  autoClosedAt?: string | null;
  reopenedAt?: string | null;
  status: POStatus;
  amount: number;
  totalAmount: number;
  notes: string;
  lines: POLine[];
}

// ── GL ────────────────────────────────────────────────────────────────────────

export type JEStatus = 'Draft' | 'Posted';
export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';

export interface RawAccountCount {
  children?: number;
}

export interface RawAccount {
  id: string;
  code?: string | null;
  name?: string | null;
  type?: string | null;
  parentId?: string | null;
  isPostable?: boolean | null;
  isActive?: boolean | null;
  isPartyControlAccount?: boolean;
  hasPostings?: boolean | null;
  reportGroup?: string | null;
  reportSubGroup?: string | null;
  cashFlowClass?: string | null;
  normalSide?: string | null;
  _count?: RawAccountCount | null;
  journalLines?: Array<{ id: string }> | null;
  level?: number | null;
  depth?: number | null;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  type: string;
  parentId: string | null;
  isPostable: boolean;
  isActive: boolean;
  isPartyControlAccount?: boolean;
  reportGroup: string;
  reportSubGroup: string;
  cashFlowClass?: string | null;
  normalSide: string;
  hasChildren: boolean;
  hasPostings: boolean;
  level: number;
  depth: number;
}

export interface RawJELine {
  id?: string;
  lineNo?: number;
  accountId?: string;
  description?: string | null;
  debit?: number | string | null;
  credit?: number | string | null;
  account?: unknown;
}

export interface RawJournalEntry {
  id: string;
  entryNo?: string | null;
  date?: string | null;
  memo?: string | null;
  source?: string | null;
  status?: string | null;
  totalDebit?: number | string | null;
  totalCredit?: number | string | null;
  periodId?: string | null;
  postedAt?: string | null;
  lines?: RawJELine[] | null;
}

export interface JELine {
  id?: string;
  lineNo?: number;
  accountId: string;
  description: string;
  debit: number;
  credit: number;
  account: unknown;
}

export interface JournalEntry {
  id: string;
  entryNo: string;
  date: string;
  memo: string;
  source: string;
  status: JEStatus;
  totalDebit: number;
  totalCredit: number;
  periodId: string | null;
  postedAt: string | null;
  lines: JELine[];
}

export interface JEFormHeader {
  date: string;
  memo: string;
  source: string;
}

export interface JEFormLine {
  accountId: string;
  description?: string;
  debit: number | string;
  credit: number | string;
}

// ── Banking ───────────────────────────────────────────────────────────────────

export type TxnType = 'income' | 'expense' | 'transfer';

export interface RawBankAccount {
  id: string;
  name?: string | null;
  bankName?: string | null;
  code?: string | null;
  accountNumber?: string | null;
  last4?: string | null;
  currentBalance?: number | string | null;
  balance?: number | string | null;
  currency?: string | null;
  isActive?: boolean | null;
  _count?: { transactions?: number } | null;
}

export interface BankAccount {
  id: string;
  name: string;
  code: string;
  bankName: string;
  accountNumber: string;
  balance: number;
  currency: string;
  isActive: boolean;
  transactionCount: number;
}

export interface RawBankTransaction {
  id: string;
  date?: string | null;
  description?: string | null;
  amount?: number | string | null;
  cashAmount?: number | string | null;
  type?: string | null;
  bankAccountId?: string | null;
  accountId?: string | null;
  reference?: string | null;
  status?: string | null;
  notes?: string | null;
  costCenter?: string | null;
  taxType?: string | null;
  taxRate?: number | string | null;
  bankAccount?: unknown;
  toAccountId?: string | null;
  toBankAccountId?: string | null;
  payee?: string | null;
  expenseAccountId?: string | null;
  receivedFrom?: string | null;
  incomeAccountId?: string | null;
}

export interface BankTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  baseAmount?: string;
  type: TxnType;
  accountId: string;
  reference: string;
  status: string;
  notes: string;
  costCenter: string;
  taxType: string;
  taxRate: number;
  bankAccount: unknown;
  toAccountId: string;
  payee: string;
  expenseAccountId: string;
  receivedFrom: string;
  incomeAccountId: string;
}

export interface BankAccountFormData {
  accountNickname?: string;
  bankName?: string;
  last4?: string;
  currency?: string;
  openingBalance?: number | string;
}

export interface BankTxnFormData {
  amount?: number | string;
  date?: string;
  description?: string;
  reference?: string;
  notes?: string;
  costCenter?: string;
  taxType?: string;
  taxRate?: number | string;
  fromAccountId?: string;
  paidFromId?: string;
  depositToId?: string;
  toAccountId?: string;
  payee?: string;
  expenseAccountId?: string;
  receivedFrom?: string;
  incomeAccountId?: string;
}

// ── Inventory ─────────────────────────────────────────────────────────────────

export type ItemStockStatus = 'In Stock' | 'Low Stock' | 'Out of Stock';
export type AdjType = 'Quantity' | 'Value';
export type AdjStatus = 'Draft' | 'Approved' | 'Void';

export interface RawInventoryItem {
  id: string;
  sku?: string | null;
  name?: string | null;
  type?: string | null;
  categoryId?: string | null;
  category?: { name?: string; code?: string } | null;
  openingStock?: number | string | null;
  stockQty?: number | string | null;
  stock?: number | string | null;
  currentStock?: number | string | null;
  cost?: number | string | null;
  costPrice?: number | string | null;
  price?: number | string | null;
  sellingPrice?: number | string | null;
  unit?: string | null;
  purchaseUnit?: string | null;
  purchaseConversionFactor?: number | string | null;
  sellUnit?: string | null;
  sellConversionFactor?: number | string | null;
  notes?: string | null;
  description?: string | null;
  barcode?: string | null;
  weight?: number | string | null;
  reorderPoint?: number | string | null;
  inventoryAccountId?: string | null;
  revenueAccountId?: string | null;
  cogsAccountId?: string | null;
  isActive?: boolean | null;
}

export interface InventoryItem {
  id: string;
  sku: string;
  code?: string;
  name: string;
  type: string;
  categoryId: string | null;
  category: string;
  categoryCode: string;
  stock: number;
  currentStock: number;
  cost: number;
  price: number;
  unit: string;
  purchaseUnit: string;
  purchaseConversionFactor: number | null;
  sellUnit: string;
  sellConversionFactor: number | null;
  notes: string;
  description: string;
  barcode: string;
  weight: number | string;
  openingStock: number;
  reorderPoint: number;
  inventoryAccountId: string;
  revenueAccountId: string;
  cogsAccountId: string;
  isActive: boolean;
  status: ItemStockStatus;
}

export interface RawItemCategory {
  id: string;
  name?: string | null;
  code?: string | null;
  description?: string | null;
  isActive?: boolean | null;
  skuSequence?: number | null;
}

export interface ItemCategory {
  id: string;
  name: string;
  code: string;
  description: string;
  isActive: boolean;
  skuSequence: number;
}

export interface RawAdjLine {
  oldQty?: number | string | null;
  newQty?: number | string | null;
  qtyDiff?: number | string | null;
  unitCost?: number | string | null;
  totalValue?: number | string | null;
  [key: string]: unknown;
}

export interface RawStockAdjustment {
  id: string;
  postsLineAccounts?: boolean;
  number?: string | null;
  date?: string | null;
  type?: string | null;
  reason?: string | null;
  notes?: string | null;
  status?: string | null;
  lines?: RawAdjLine[] | null;
}

export interface AdjLine {
  oldQty: number;
  newQty: number;
  qtyDiff: number;
  unitCost: number;
  totalValue: number;
  [key: string]: unknown;
}

export interface StockAdjustment {
  id: string;
  postsLineAccounts: boolean;
  _id: string;
  number: string;
  date: string;
  type: AdjType;
  reason: string;
  notes: string;
  status: AdjStatus;
  lines: AdjLine[];
}

// ── HR ────────────────────────────────────────────────────────────────────────

export type EmployeeStatus = 'Active' | 'Inactive' | 'On Leave';
export type EmploymentType = 'Full-time' | 'Contract';

export interface RawEmployee {
  employmentEndDate?: string | null;
  contractEndDate?: string | null;
  leavingReason?: string | null;
  ptkpStatus?: string | null;
  ptkpYear?: number | null;
  workWeekDays?: number;

  id: string;
  employeeNo?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  department?: { name?: string; id?: string } | string | null;
  departmentId?: string | null;
  position?: { name?: string; id?: string } | string | null;
  positionId?: string | null;
  status?: string | null;
  type?: string | null;
  ktp?: string | null;
  dob?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  accountHolder?: string | null;
  npwp?: string | null;
  bpjsKesehatan?: string | null;
  bpjsKetenagakerjaan?: string | null;
  basicSalary?: number | string | null;
  joinDate?: string | null;
  address?: string | null;
  allowances?: Array<{
    id?: string | null;
    name?: string | null;
    postingAccountId?: string | null;
    isFixed?: boolean | null;
    amount?: number | string | null;
  }> | null;
  deductions?: Array<{
    id?: string | null;
    name?: string | null;
    postingAccountId?: string | null;
    isFixed?: boolean | null;
    amount?: number | string | null;
  }> | null;
  compensationItems?: Array<{
    id?: string | null;
    type?: string | null;
    name?: string | null;
    postingAccountId?: string | null;
    isFixed?: boolean | null;
    amount?: number | string | null;
  }> | null;
}

export interface Employee {
  employmentEndDate?: string | null;
  contractEndDate?: string | null;
  leavingReason?: string | null;
  ptkpStatus?: string | null;
  ptkpYear?: number | null;
  workWeekDays?: number;

  id: string;
  employeeNo: string;
  name: string;
  email: string;
  phone: string;
  department: string;
  departmentId: string;
  position: string;
  positionId: string;
  status: EmployeeStatus;
  /** 'Full-time' | 'Contract' — the API's FULL_TIME / CONTRACT, as the form spells it. */
  type: EmploymentType;
  ktp: string;
  /** YYYY-MM-DD, sliced from the API's DateTime for a date input. */
  dob: string;
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  npwp: string;
  bpjsKesehatan: string;
  bpjsKetenagakerjaan: string;
  basicSalary: number;
  joinDate: string;
  address: string;
  allowances?: Array<{
    id: string;
    name: string;
    postingAccountId?: string | null;
    isFixed?: boolean | null;
    amount: number;
  }>;
  deductions?: Array<{
    id: string;
    name: string;
    postingAccountId?: string | null;
    isFixed?: boolean | null;
    amount: number;
  }>;
}

// ── Returns ───────────────────────────────────────────────────────────────────

// Mirrors prisma's ReturnStatus enum. Sales returns use 'Pending Credit Note',
// purchase returns 'Pending Debit Note'; the rest are shared.
export type ReturnStatus    = 'Draft' | 'Approved' | 'Pending Credit Note' | 'Pending Debit Note' | 'Applied' | 'Pending Approval' | 'Void';
export type CreditNoteStatus = 'Draft' | 'Applied' | 'Void';
export type DebitNoteStatus = 'Draft' | 'Applied' | 'Void';

export interface RawReturnLine {
  id?: string;
  sourceInvoiceLineId?: string | null;
  goodsReceived?: boolean;
  inventoryCost?: number | string | null;
  itemId?: string | null;
  itemName?: string | null;
  item?: { name?: string } | null;
  qtySold?: number | string | null;
  qtyReturn?: number | string | null;
  unit?: string | null;
  price?: number | string | null;
  lineTotal?: number | string | null;
}

export interface RawSalesReturn {
  id: string;
  number?: string | null;
  customerId?: string | null;
  customer?: { name?: string } | null;
  invoiceId?: string | null;
  invoice?: { number?: string } | null;
  returnDate?: string | null;
  warehouseId?: string | null;
  arAccountId?: string | null;
  returnAccountId?: string | null;
  taxAccountId?: string | null;
  applyTax?: boolean | null;
  taxIncluded?: boolean | null;
  taxRate?: number | string | null;
  subtotal?: number | string | null;
  taxAmount?: number | string | null;
  totalAmount?: number | string | null;
  reason?: string | null;
  notes?: string | null;
  status?: string | null;
  lines?: RawReturnLine[] | null;
}

export interface SalesReturnLine {
  id?: string;
  sourceInvoiceLineId?: string | null;
  goodsReceived?: boolean;
  inventoryCost?: number | null;
  itemId: string;
  itemName: string;
  qtySold: number;
  qtyReturn: number;
  unit: string;
  price: number;
  lineTotal: number;
}

export interface SalesReturn {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  invoiceId: string;
  invoiceNumber: string;
  returnDate: string;
  warehouseId: string;
  arAccountId: string;
  returnAccountId: string;
  taxAccountId: string;
  applyTax: boolean;
  taxIncluded: boolean;
  taxRate: number;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  reason: string;
  notes: string;
  status: ReturnStatus;
  lines: SalesReturnLine[];
}

export interface RawPRLine {
  id?: string;
  lineKey?: string | null;
  itemId?: string | null;
  description?: string | null;
  item?: { name?: string } | null;
  qtyPurchased?: number | string | null;
  qtyReturn?: number | string | null;
  unit?: string | null;
  price?: number | string | null;
  lineTotal?: number | string | null;
}

export interface RawPurchaseReturn {
  id: string;
  number?: string | null;
  vendorId?: string | null;
  vendor?: { name?: string } | null;
  billId?: string | null;
  bill?: { number?: string } | null;
  returnDate?: string | null;
  warehouseId?: string | null;
  apAccountId?: string | null;
  returnAccountId?: string | null;
  taxAccountId?: string | null;
  applyTax?: boolean | null;
  taxIncluded?: boolean | null;
  taxRate?: number | string | null;
  subtotal?: number | string | null;
  taxAmount?: number | string | null;
  totalAmount?: number | string | null;
  reason?: string | null;
  notes?: string | null;
  status?: string | null;
  lines?: RawPRLine[] | null;
}

export interface PurchaseReturnLine {
  id?: string;
  lineKey: string;
  itemId: string;
  description: string;
  qtyPurchased: number;
  qtyReturn: number;
  unit: string;
  price: number;
  lineTotal: number;
}

export interface PurchaseReturn {
  id: string;
  number: string;
  vendorId: string;
  vendorName: string;
  billId: string;
  billNumber: string;
  returnDate: string;
  warehouseId: string;
  apAccountId: string;
  returnAccountId: string;
  taxAccountId: string;
  applyTax: boolean;
  taxIncluded: boolean;
  taxRate: number;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  reason: string;
  notes: string;
  status: ReturnStatus;
  lines: PurchaseReturnLine[];
}

export interface RawCreditNote {
  id: string;
  number?: string | null;
  salesReturnId?: string | null;
  salesReturn?: { number?: string } | null;
  customerId?: string | null;
  customer?: { name?: string } | null;
  sourceInvoiceId?: string | null;
  sourceInvoice?: { number?: string } | null;
  date?: string | null;
  settlementType?: string | null;
  settlementRef?: string | null;
  refundBankAccountId?: string | null;
  refundMethod?: string | null;
  arAccountId?: string | null;
  returnAccountId?: string | null;
  taxAccountId?: string | null;
  settlementAccountId?: string | null;
  applyTax?: boolean | null;
  amount?: number | string | null;
  taxAmount?: number | string | null;
  note?: string | null;
  status?: string | null;
}

export interface CreditNote {
  id: string;
  number: string;
  salesReturnId: string;
  returnId: string;
  returnNumber: string;
  customerId: string;
  customerName: string;
  sourceInvoiceId: string;
  sourceInvoiceNumber: string;
  date: string;
  settlementType: string;
  settlementRef: string;
  refundBankId: string;
  refundMethod: string;
  arAccountId: string;
  returnAccountId: string;
  taxAccountId: string;
  settlementAccountId: string;
  applyTax: boolean;
  amount: number;
  taxAmount: number;
  note: string;
  status: CreditNoteStatus;
}

export interface RawDebitNote {
  id: string;
  number?: string | null;
  purchaseReturnId?: string | null;
  purchaseReturn?: { number?: string } | null;
  vendorId?: string | null;
  vendor?: { name?: string } | null;
  sourceBillId?: string | null;
  sourceBill?: { number?: string } | null;
  date?: string | null;
  settlementType?: string | null;
  settlementRef?: string | null;
  refundBankAccountId?: string | null;
  refundMethod?: string | null;
  apAccountId?: string | null;
  returnAccountId?: string | null;
  taxAccountId?: string | null;
  settlementAccountId?: string | null;
  applyTax?: boolean | null;
  amount?: number | string | null;
  taxAmount?: number | string | null;
  note?: string | null;
  status?: string | null;
}

export interface DebitNote {
  id: string;
  number: string;
  purchaseReturnId: string;
  returnId: string;
  returnNumber: string;
  vendorId: string;
  vendorName: string;
  sourceBillId: string;
  sourceBillNumber: string;
  date: string;
  settlementType: string;
  settlementRef: string;
  refundBankId: string;
  refundMethod: string;
  apAccountId: string;
  returnAccountId: string;
  taxAccountId: string;
  settlementAccountId: string;
  applyTax: boolean;
  amount: number;
  taxAmount: number;
  note: string;
  status: DebitNoteStatus;
}

export interface Warehouse {
  id: string;
  name?: string;
  [key: string]: unknown;
}

export interface RawCustomerCategory {
  id: string;
  name?: string | null;
  prefix?: string | null;
  defaultCreditLimit?: number | string | null;
  defaultPaymentTerms?: number | string | null;
  defaultDiscount?: number | string | null;
  description?: string | null;
  _count?: { customers?: number } | null;
}

export interface CustomerCategory {
  id: string;
  name: string;
  prefix: string;
  defaultCreditLimit: number;
  defaultPaymentTerms: number;
  defaultDiscount: number;
  description: string;
  customerCount: number;
}

// ── Access Control ────────────────────────────────────────────────────────────

export type ModuleKey =
  | 'DASHBOARD' | 'GL_COA' | 'GL_JOURNAL'
  | 'AR_INVOICES' | 'AR_SALES_ORDERS' | 'AR_PAYMENTS' | 'AR_CREDITS' | 'AR_CUSTOMERS'
  | 'AP_POS' | 'AP_BILLS' | 'AP_PAYMENTS' | 'AP_DEBITS' | 'AP_VENDORS'
  | 'INV_ITEMS' | 'INV_CATEGORIES' | 'INV_ADJ'
  | 'HR_EMPLOYEES' | 'HR_ATTENDANCE' | 'HR_PAYROLL'
  | 'BANKING' | 'INTEGRATIONS' | 'REPORTS' | 'COMPANY' | 'SETTINGS';

export type RoleType = 'ADMIN' | 'ACCOUNTANT' | 'VIEWER' | 'CUSTOM';
export type InvoiceAccessScope = 'ALL' | 'OWN';

export interface Permission {
  id: string;
  roleId: string;
  moduleKey: ModuleKey;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface Role {
  id: string;
  organizationId: string;
  name: string;
  roleType: RoleType;
  invoiceAccessScope: InvoiceAccessScope;
  isActive: boolean;
  allowedDays: string[] | null;
  startTime: string | null;
  endTime: string | null;
  permissions: Permission[];
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

export interface DashboardSummary {
  cashOnHand: number;
  overdueInvoicesAmount: number;
  netCashFlow: number;
  outstandingBillsAmount: number;
  recentInvoices: Pick<Invoice, 'id' | 'number' | 'customerName' | 'issueDate' | 'dueDate' | 'totalAmount' | 'status'>[];
  recentPayments: Pick<ARPayment, 'id' | 'number' | 'customerName' | 'date' | 'totalAmount' | 'status'>[];
  recentBills: Pick<Bill, 'id' | 'number' | 'vendorName' | 'issueDate' | 'dueDate' | 'totalAmount' | 'status'>[];
}

// ── Audit Log ─────────────────────────────────────────────────────────────────

export interface RawAuditLog {
  id: string;
  actor?: { fullName?: string; name?: string; email?: string } | null;
  entityType?: string | null;
  entityId?: string | null;
  action?: string | null;
  payload?: unknown;
  createdAt?: string | null;
}

export interface AuditLog {
  id: string;
  actorName: string;
  actorEmail: string;
  entityType: string;
  entityLabel: string;
  entityId: string;
  action: string;
  actionLabel: string;
  payload: unknown;
  createdAt: string | null | undefined;
}
