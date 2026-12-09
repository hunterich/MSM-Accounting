import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../../components/UI/Modal';
import { useDiscardChanges, useWarnBeforeUnload } from '../../components/UI/DiscardChangesDialog';
import Button from '../../components/UI/Button';
import Input from '../../components/UI/Input';
import SearchableSelect from '../../components/UI/SearchableSelect';
import { useCustomers, useCreateCustomer } from '../../hooks/useAR';
import { useBankAccounts, useCreateBankAccount } from '../../hooks/useBanking';
import { useAccountsByType } from '../../hooks/useGL';
import { useCreateEcommerceConnection, useUpdateEcommerceConnection } from '../../hooks/useIntegrations';
import { shopMappingsSchema } from '../../../types/api';
import { FEE_GROUP_LABELS, FEE_LINES, KEY_TO_SLOT, MANUAL_FEE_KEYS, type SettlementFeeKey } from '../../utils/settlementMapping';
import type {
    EcommerceConnection,
    EcommercePlatform,
    ImportStatusFilter,
    ShopMappings,
    ShopPaymentMode,
} from '../../types';
import { X } from 'lucide-react';

interface Props {
    isOpen: boolean;
    onClose: () => void;
    existingShops: EcommerceConnection[];
    canCreate: boolean;
    editShop?: EcommerceConnection | null;
}

interface SelectOption { value: string; label: string }

type Tab = 'general' | 'shipping' | 'others';

const platformOptions: SelectOption[] = [
    { value: 'Shopee', label: 'Shopee Indonesia' },
    { value: 'TikTok', label: 'TikTok Shop' },
];

const emptyMappings = (): ShopMappings => ({
    paymentMode: 'settlement_import',
    vatInclusive: false,
    fees: {},
    shipping: {},
    others: { notes: '' },
});

const comparableSettings = (value: object): string =>
    JSON.stringify(value, (_key, entry: unknown) => entry === '' || entry === null ? undefined : entry);

const ConnectShopModal = ({ isOpen, onClose, existingShops, canCreate, editShop }: Props): React.ReactElement => {
    const [tab, setTab] = useState<Tab>('general');

    // Top-level connection fields
    const [platform, setPlatform] = useState<EcommercePlatform>('Shopee');
    const [name, setName] = useState('');
    const [customerId, setCustomerId] = useState('');
    const [holdingAccountId, setHoldingAccountId] = useState('');
    const [importStatusFilter, setImportStatusFilter] = useState<ImportStatusFilter>('Shipped');
    const [mappings, setMappings] = useState<ShopMappings>(emptyMappings());
    const [errors, setErrors] = useState<Record<string, string>>({});

    // Inline quick-create state
    const [showNewCustomer, setShowNewCustomer] = useState(false);
    const [newCustomerName, setNewCustomerName] = useState('');
    const [newCustomerError, setNewCustomerError] = useState('');
    const [showNewAccount, setShowNewAccount] = useState(false);
    const [newAccountName, setNewAccountName] = useState('');
    const [newAccountBank, setNewAccountBank] = useState('');
    const [newAccountNumber, setNewAccountNumber] = useState('');
    const [newAccountError, setNewAccountError] = useState('');
    const discardChanges = useDiscardChanges();
    const initialSettings = {
        platform: editShop?.platform ?? 'Shopee',
        name: editShop?.name ?? '',
        customerId: editShop?.customerId ?? '',
        holdingAccountId: editShop?.holdingAccountId ?? '',
        importStatusFilter: editShop?.importStatusFilter ?? 'Shipped',
        mappings: { ...emptyMappings(), ...(editShop?.mappings ?? {}) },
    };
    const dirty = comparableSettings({ platform, name: name.trim(), customerId, holdingAccountId, importStatusFilter, mappings })
        !== comparableSettings(initialSettings)
        || (showNewCustomer && !!newCustomerName.trim())
        || (showNewAccount && [newAccountName, newAccountBank, newAccountNumber].some(value => !!value.trim()));
    useWarnBeforeUnload(isOpen && dirty);

    // Data
    const { data: customersData } = useCustomers();
    const customers = customersData?.data ?? [];
    const { data: bankAccounts = [] } = useBankAccounts();
    const { data: revenueAccounts = [] } = useAccountsByType('Revenue', { enabled: isOpen });
    const { data: expenseAccounts = [] } = useAccountsByType('Expense', { enabled: isOpen });
    const { data: assetAccounts = [] } = useAccountsByType('Asset', { enabled: isOpen });
    const { data: liabilityAccounts = [] } = useAccountsByType('Liability', { enabled: isOpen });

    // Mutations
    const createConnection = useCreateEcommerceConnection();
    const updateConnection = useUpdateEcommerceConnection();
    const saving = createConnection.isPending || updateConnection.isPending;
    useEffect(() => {
        if (!isOpen || !editShop) return;
        setTab('general'); setPlatform(editShop.platform); setName(editShop.name);
        setCustomerId(editShop.customerId); setHoldingAccountId(editShop.holdingAccountId);
        setImportStatusFilter(editShop.importStatusFilter);
        setMappings({ ...emptyMappings(), ...(editShop.mappings ?? {}) });
        setErrors({});
    }, [isOpen, editShop?.id]);
    const createCustomer = useCreateCustomer();
    const createBankAccount = useCreateBankAccount();

    const customerOptions: SelectOption[] = useMemo(
        () => customers.map((c) => ({ value: c.id, label: c.name })),
        [customers]
    );
    const bankOptions: SelectOption[] = useMemo(
        () => bankAccounts.map((b) => ({ value: b.id, label: b.name })),
        [bankAccounts]
    );
    const revenueOptions: SelectOption[] = useMemo(
        () => revenueAccounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
        [revenueAccounts]
    );
    const expenseOptions: SelectOption[] = useMemo(
        () => expenseAccounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
        [expenseAccounts]
    );
    const inputTaxOptions: SelectOption[] = useMemo(
        () => assetAccounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
        [assetAccounts]
    );
    const taxOptions: SelectOption[] = useMemo(
        () => [...assetAccounts, ...liabilityAccounts, ...expenseAccounts].map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
        [assetAccounts, liabilityAccounts, expenseAccounts]
    );
    const roundingOptions: SelectOption[] = useMemo(
        () => [...expenseAccounts, ...revenueAccounts].map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
        [expenseAccounts, revenueAccounts]
    );

    const reset = () => {
        setTab('general');
        setPlatform('Shopee');
        setName('');
        setCustomerId('');
        setHoldingAccountId('');
        setImportStatusFilter('Shipped');
        setMappings(emptyMappings());
        setErrors({});
        setShowNewCustomer(false); setNewCustomerName(''); setNewCustomerError('');
        setShowNewAccount(false); setNewAccountName(''); setNewAccountBank(''); setNewAccountNumber(''); setNewAccountError('');
    };

    const close = () => { reset(); onClose(); };
    const requestClose = () => {
        if (!saving) discardChanges.close(dirty, close);
    };

    const setMapping = <K extends keyof ShopMappings>(key: K, value: ShopMappings[K]) => {
        setMappings((prev) => ({ ...prev, [key]: value }));
    };
    const setFee = (key: keyof NonNullable<ShopMappings['fees']>, value: string | null) => {
        setMappings((prev) => ({ ...prev, fees: { ...(prev.fees ?? {}), [key]: value || null } }));
        setErrors((e) => ({ ...e, [`fees.${key}`]: '' }));
    };
    const setShipping = (key: keyof NonNullable<ShopMappings['shipping']>, value: string | null) => {
        setMappings((prev) => ({ ...prev, shipping: { ...(prev.shipping ?? {}), [key]: value || null } }));
    };
    const setFeeTax = (patch: NonNullable<ShopMappings['tax']>) => {
        setMappings((prev) => ({ ...prev, tax: { ...(prev.tax ?? {}), ...patch } }));
        setErrors((e) => ({ ...e, 'tax.inputTaxAccountId': '' }));
    };
    const setOther = (key: keyof NonNullable<ShopMappings['others']>, value: string | null) => {
        setMappings((prev) => ({ ...prev, others: { ...(prev.others ?? {}), [key]: (value ?? '') as never } }));
        setErrors((e) => ({ ...e, [`others.${key}`]: '' }));
    };
    const setFeeLine = (key: SettlementFeeKey, value: string | null) => {
        setMappings((prev) => ({ ...prev, feeLines: { ...(prev.feeLines ?? {}), [key]: value || null } }));
    };
    const feeLineOptions = (key: SettlementFeeKey): SelectOption[] => {
        if (key === 'customTax') return taxOptions;
        if (key === 'buyerShipping' || key === 'shippingRebate' || key === 'platformRebate') return revenueOptions;
        return expenseOptions;
    };
    // Manual fee recording (#222): the platform's fees are journaled by the
    // user, so their accounts and the Detailed rows for them are not needed.
    const manualFees = mappings.feeRecording === 'manual';
    const statementLines = (platform === 'TikTok' ? FEE_LINES.TIKTOK : FEE_LINES.SHOPEE)
        .filter((line) => !manualFees || !MANUAL_FEE_KEYS.has(line.key));
    const required = <span className="text-danger-600"> *</span>;

    const handleQuickCreateCustomer = async () => {
        const trimmed = newCustomerName.trim();
        if (!trimmed) { setNewCustomerError('Name is required.'); return; }
        const autoCode = trimmed.replace(/\s+/g, '-').toUpperCase().slice(0, 10);
        try {
            const created = await createCustomer.mutateAsync({ name: trimmed, code: autoCode }) as { id: string };
            setCustomerId(created.id);
            setShowNewCustomer(false);
            setNewCustomerName(''); setNewCustomerError('');
            setErrors((e) => ({ ...e, customerId: '' }));
        } catch (err) {
            setNewCustomerError(err instanceof Error ? err.message : 'Failed to create customer.');
        }
    };

    const handleQuickCreateAccount = async () => {
        if (!newAccountName.trim()) { setNewAccountError('Account name is required.'); return; }
        try {
            const created = await createBankAccount.mutateAsync({
                accountNickname: newAccountName.trim(),
                bankName: newAccountBank.trim(),
                last4: newAccountNumber.trim(),
                currency: 'IDR',
                openingBalance: '0',
            } as Parameters<typeof createBankAccount.mutateAsync>[0]);
            setHoldingAccountId((created as { id: string }).id);
            setShowNewAccount(false);
            setNewAccountName(''); setNewAccountBank(''); setNewAccountNumber(''); setNewAccountError('');
            setErrors((e) => ({ ...e, holdingAccountId: '' }));
        } catch (err) {
            setNewAccountError(err instanceof Error ? err.message : 'Failed to create account.');
        }
    };

    const validate = (): Record<string, string> => {
        const next: Record<string, string> = {};
        const trimmedName = name.trim();
        if (!trimmedName) next.name = 'Shop name is required.';
        if (!editShop && !customerId) next.customerId = 'Default customer is required.';
        if (!holdingAccountId) next.holdingAccountId = 'Settlement account is required.';

        const dup = existingShops.some((s) =>
            s.id !== editShop?.id && s.platform === platform && s.name.trim().toLowerCase() === trimmedName.toLowerCase()
        );
        if (dup) next.name = 'This shop already exists for the selected platform.';

        const parsed = shopMappingsSchema.safeParse(mappings);
        if (!parsed.success) {
            for (const issue of parsed.error.issues) {
                next[issue.path.join('.')] = issue.message;
            }
        }

        setErrors(next);
        return next;
    };

    // Fields shown in the General tab's settlement block, wherever their mapping lives.
    const GENERAL_TAB_ERRORS = new Set(['others.withholdingTaxAccountId']);

    const handleSave = async () => {
        const found = Object.keys(validate());
        if (found.length) {
            // Switch to the tab where the first error lives so the user sees it.
            const onGeneral = (k: string) => GENERAL_TAB_ERRORS.has(k) || !(k.startsWith('shipping.') || k.startsWith('others.'));
            if (found.some(onGeneral)) setTab('general');
            else if (found.some((k) => k.startsWith('shipping.'))) setTab('shipping');
            else setTab('others');
            return;
        }
        try {
            if (editShop) {
                await updateConnection.mutateAsync({ id: editShop.id, holdingAccountId, mappings });
            } else await createConnection.mutateAsync({
                platform,
                name: name.trim(),
                customerId,
                holdingAccountId,
                status: 'Active',
                importStatusFilter,
                mappings,
            });
            close();
        } catch (err) {
            setErrors((e) => ({ ...e, _root: err instanceof Error ? err.message : 'Failed to save shop connection.' }));
        }
    };

    const tabBtn = (id: Tab, label: string) => (
        <button
            type="button"
            onClick={() => setTab(id)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${tab === id
                ? 'border-primary-500 text-primary-700'
                : 'border-transparent text-neutral-600 hover:text-neutral-900'}`}
        >
            {label}
        </button>
    );

    const fieldErr = (k: string) =>
        errors[k] ? <div className="form-feedback invalid-feedback">{errors[k]}</div> : null;

    return (
        <Modal title={editShop ? `Edit accounting settings — ${editShop.name}` : "Connect New Shop"} isOpen={isOpen} onClose={requestClose} size="lg">
            {discardChanges.dialog}
            <div className="border-b border-neutral-200 -mx-6 -mt-6 px-6 mb-4">
                <div className="flex gap-1">
                    {tabBtn('general', 'General')}
                    {tabBtn('shipping', 'Shipping & Fees')}
                    {tabBtn('others', 'Others')}
                </div>
            </div>

            {errors._root ? (
                <div className="mb-3 rounded-md border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-700">
                    {errors._root}
                </div>
            ) : null}

            {editShop && <p className="mb-4 text-sm text-neutral-600">Changes apply to future imports and settlements. Posted invoices and journals are not changed. Existing unsettled receipts remain in their original settlement account; fee mappings apply when the settlement is imported. Transfer remaining balances separately.</p>}
            {/* ── General ─────────────────────────────────────────────── */}
            {tab === 'general' && (
                <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="form-label">Platform <span className="text-danger-600">*</span></label>
                            <select
                                className="w-full h-10 px-3 rounded-md border border-neutral-300 bg-neutral-0 text-sm focus:border-primary-500 focus:outline-0"
                                value={platform}
                                disabled={!!editShop}
                                onChange={(e) => setPlatform(e.target.value as EcommercePlatform)}
                            >
                                {editShop && !platformOptions.some((opt) => opt.value === editShop.platform) && (
                                    <option value={editShop.platform} disabled>{editShop.platform} (import not supported)</option>
                                )}
                                {platformOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="form-label">Shop Name <span className="text-danger-600">*</span></label>
                            <Input
                                disabled={!!editShop}
                                placeholder="e.g. MyShopeeStore_01"
                                value={name}
                                onChange={(e) => { setName(e.target.value); setErrors((er) => ({ ...er, name: '' })); }}
                            />
                            {fieldErr('name')}
                        </div>
                    </div>

                    <div>
                        <label className="form-label">Sales Payment Mode <span className="text-danger-600">*</span></label>
                        <div className="flex flex-col gap-2 mt-1">
                            <label className="flex items-start gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="paymentMode"
                                    checked={mappings.paymentMode === 'direct'}
                                    onChange={() => setMapping('paymentMode', 'direct' as ShopPaymentMode)}
                                    className="mt-0.5"
                                />
                                <span className="text-sm">
                                    <strong>{platform === 'Shopee' ? 'Paid · Record fees manually' : 'Direct payment'}</strong>
                                    <span className="block text-neutral-500 text-xs">{platform === 'Shopee' ? 'Record a receipt into the marketplace clearing account at order import. Enter fees later in a payment journal.' : 'Sales are recorded as paid immediately.'}</span>
                                </span>
                            </label>
                            <label className="flex items-start gap-2 cursor-pointer">
                                <input
                                    type="radio"
                                    name="paymentMode"
                                    checked={mappings.paymentMode === 'settlement_import'}
                                    onChange={() => setMapping('paymentMode', 'settlement_import' as ShopPaymentMode)}
                                    className="mt-0.5"
                                />
                                <span className="text-sm">
                                    <strong>{platform === 'Shopee' ? 'Unpaid · Import settlement' : 'Pay via settlement import'}</strong>
                                    <span className="block text-neutral-500 text-xs">{platform === 'Shopee' ? 'Leave invoices open. Import the Shopee income report to record the receipt and the mapped fees.' : 'Sales are unpaid until you import the platform settlement file.'}</span>
                                </span>
                            </label>
                        </div>
                    </div>

                    {mappings.paymentMode === 'settlement_import' && (
                        <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3 space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-wide text-neutral-600">Settlement fee accounts</div>
                            <fieldset className="space-y-2">
                                <legend className="form-label">Fee recording</legend>
                                <label className="flex items-start gap-2 cursor-pointer">
                                    <input type="radio" name="feeRecording" className="mt-0.5"
                                        checked={!manualFees}
                                        onChange={() => setMapping('feeRecording', 'automatic')} />
                                    <span className="text-sm">
                                        <strong>Record fees automatically</strong>
                                        <span className="block text-neutral-500 text-xs">The settlement posts every platform fee to the accounts below.</span>
                                    </span>
                                </label>
                                <label className="flex items-start gap-2 cursor-pointer">
                                    <input type="radio" name="feeRecording" className="mt-0.5"
                                        checked={manualFees}
                                        onChange={() => setMapping('feeRecording', 'manual')} />
                                    <span className="text-sm">
                                        <strong>I&apos;ll journal fees myself</strong>
                                        <span className="block text-neutral-500 text-xs">Commission, service, payment, ads, affiliate, Growth Xtra and logistics service fees, with their PPN, stay in the settlement account. Record them in a weekly payment journal from the {platform} statement. PPh 22, discounts, vouchers, shipping and rebates still post automatically.</span>
                                    </span>
                                </label>
                                <p className="integrations-field-hint">Applies to settlements imported after you save. Orders already settled are never changed.</p>
                            </fieldset>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="form-label">Additional Merchant Discount{required}</label>
                                    <SearchableSelect options={expenseOptions} value={mappings.fees?.sellerDiscountAccountId ?? ''} onChange={(v) => setFee('sellerDiscountAccountId', v)} placeholder="Select expense account..." />
                                    <span className="integrations-field-hint">Seller discounts and promotions.</span>
                                    {fieldErr('fees.sellerDiscountAccountId')}
                                </div>
                                <div>
                                    <label className="form-label">Additional / Deficiency Shipping Expense{required}</label>
                                    <SearchableSelect options={expenseOptions} value={mappings.fees?.shippingVarianceAccountId ?? ''} onChange={(v) => setFee('shippingVarianceAccountId', v)} placeholder="Select expense account..." />
                                    <span className="integrations-field-hint">Shipping over/under charges{platform === 'TikTok' && !manualFees ? ' and the logistics service fee' : ''}.</span>
                                    {fieldErr('fees.shippingVarianceAccountId')}
                                </div>
                                {!manualFees && (
                                <div>
                                    <label className="form-label">Service and Additional Platform{required}</label>
                                    <SearchableSelect options={expenseOptions} value={mappings.fees?.platformFeeAccountId ?? ''} onChange={(v) => setFee('platformFeeAccountId', v)} placeholder="Select expense account..." />
                                    <span className="integrations-field-hint">{platform === 'TikTok' ? 'Commission, dynamic commission, Mall, cashback and other service fees, order processing and payment fees.' : 'Commission, AMS commission, order processing, transaction and campaign fees.'}</span>
                                    {fieldErr('fees.platformFeeAccountId')}
                                </div>
                                )}
                                <div>
                                    <label className="form-label">Adjustment Fee{required}</label>
                                    <SearchableSelect options={expenseOptions} value={mappings.fees?.adjustmentAccountId ?? ''} onChange={(v) => setFee('adjustmentAccountId', v)} placeholder="Select expense account..." />
                                    {fieldErr('fees.adjustmentAccountId')}
                                </div>
                                {!manualFees && (<>
                                <div>
                                    <label className="form-label">Affiliate Fee{required}</label>
                                    <SearchableSelect options={expenseOptions} value={mappings.fees?.affiliateFeeAccountId ?? ''} onChange={(v) => setFee('affiliateFeeAccountId', v)} placeholder="Select expense account..." />
                                    <span className="integrations-field-hint">{platform === 'TikTok' ? 'Affiliate commission (Komisi Afiliasi).' : 'Shopee service fee.'}</span>
                                    {fieldErr('fees.affiliateFeeAccountId')}
                                </div>
                                <div>
                                    <label className="form-label">Advertising Fee</label>
                                    <SearchableSelect options={expenseOptions} value={mappings.fees?.advertisingFeeAccountId ?? ''} onChange={(v) => setFee('advertisingFeeAccountId', v)} placeholder="Select expense account..." />
                                    <span className="integrations-field-hint">{platform === 'TikTok' ? 'GMV Max ads and affiliate shop ads commission. ' : ''}Required when a settlement includes this fee.</span>
                                    {fieldErr('fees.advertisingFeeAccountId')}
                                </div>
                                </>)}
                                <div>
                                    <label className="form-label">Withholding Tax (PPh 22){required}</label>
                                    <SearchableSelect options={taxOptions} value={mappings.others?.withholdingTaxAccountId ?? ''} onChange={(v) => setOther('withholdingTaxAccountId', v)} placeholder="Select liability/expense account..." />
                                    {fieldErr('others.withholdingTaxAccountId')}
                                </div>
                                {platform === 'TikTok' && !manualFees && (
                                    <div>
                                        <label className="form-label">TikTok Growth Xtra Fee</label>
                                        <SearchableSelect options={expenseOptions} value={mappings.fees?.growthXtraAccountId ?? ''} onChange={(v) => setFee('growthXtraAccountId', v)} placeholder="Select expense account..." />
                                        <span className="integrations-field-hint">Required when a settlement includes this fee.</span>
                                        {fieldErr('fees.growthXtraAccountId')}
                                    </div>
                                )}
                                {platform === 'Shopee' && !manualFees && (
                                    <>
                                        <div>
                                            <label className="form-label">Shopee Free Shipping XTRA Fee</label>
                                            <SearchableSelect options={expenseOptions} value={mappings.fees?.freeShippingXtraAccountId ?? ''} onChange={(v) => setFee('freeShippingXtraAccountId', v)} placeholder="Select expense account..." />
                                        </div>
                                        <div>
                                            <label className="form-label">Shopee Other Fee</label>
                                            <SearchableSelect options={expenseOptions} value={mappings.fees?.otherPlatformFeeAccountId ?? ''} onChange={(v) => setFee('otherPlatformFeeAccountId', v)} placeholder="Select expense account..." />
                                        </div>
                                    </>
                                )}
                            </div>
                            <div className="border-t border-neutral-200 pt-3 space-y-2">
                                <div className="form-label">Fee breakdown</div>
                                <label className="flex items-start gap-2 cursor-pointer">
                                    <input type="radio" name="feeBreakdown" className="mt-0.5"
                                        checked={mappings.feeBreakdown !== 'detailed'}
                                        onChange={() => setMapping('feeBreakdown', 'grouped')} />
                                    <span className="text-sm">
                                        <strong>Grouped</strong>
                                        <span className="block text-neutral-500 text-xs">Each fee posts to the group account above, one journal line per account.</span>
                                    </span>
                                </label>
                                <label className="flex items-start gap-2 cursor-pointer">
                                    <input type="radio" name="feeBreakdown" className="mt-0.5"
                                        checked={mappings.feeBreakdown === 'detailed'}
                                        onChange={() => setMapping('feeBreakdown', 'detailed')} />
                                    <span className="text-sm">
                                        <strong>Detailed</strong>
                                        <span className="block text-neutral-500 text-xs">Choose an account for each fee on the {platform} statement. A fee left blank posts to its group account.</span>
                                    </span>
                                </label>
                                {mappings.feeBreakdown === 'detailed' && (
                                    <table className="w-full text-sm" aria-label={`${platform} fee breakdown`}>
                                        <thead>
                                            <tr className="text-left text-xs text-neutral-500">
                                                <th className="py-1 pr-2 font-medium">Fee on the statement</th>
                                                <th className="py-1 font-medium">Account</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {statementLines.map((line) => {
                                                const [group, field] = KEY_TO_SLOT[line.key];
                                                const groupLabel = FEE_GROUP_LABELS[`${group}.${field}`] ?? 'Adjustment Fee';
                                                return (
                                                    <tr key={line.key} className="border-t border-neutral-200">
                                                        <td className="py-1.5 pr-2 align-top">
                                                            <div>{line.label}</div>
                                                            <div className="text-xs text-neutral-500">{line.column}</div>
                                                        </td>
                                                        <td className="py-1.5 w-1/2">
                                                            <SearchableSelect
                                                                options={feeLineOptions(line.key)}
                                                                value={mappings.feeLines?.[line.key] ?? ''}
                                                                onChange={(v) => setFeeLine(line.key, v)}
                                                                placeholder={`Same as ${groupLabel}`}
                                                            />
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                            {!manualFees && <div className="border-t border-neutral-200 pt-3 space-y-2">
                                <label className="flex items-start gap-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        className="mt-1"
                                        checked={mappings.tax?.feesIncludePpn === true}
                                        onChange={(e) => setFeeTax({ feesIncludePpn: e.target.checked })}
                                    />
                                    <span className="text-sm">
                                        Platform fees include PPN (PKP: claim it as input tax)
                                        <span className="block text-neutral-500 text-xs">Commission, service, transaction, campaign and similar fees are split into the net fee and PPN Masukan. Discounts, vouchers, shipping, withholding tax and refunds are not split.</span>
                                    </span>
                                </label>
                                {mappings.tax?.feesIncludePpn === true && (
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="form-label">Input Tax (PPN Masukan) Account <span className="text-danger-600">*</span></label>
                                            <SearchableSelect
                                                options={inputTaxOptions}
                                                value={mappings.tax?.inputTaxAccountId ?? ''}
                                                onChange={(v) => setFeeTax({ inputTaxAccountId: v || null })}
                                                placeholder="Select asset account..."
                                            />
                                            {fieldErr('tax.inputTaxAccountId')}
                                        </div>
                                        <div>
                                            <label className="form-label" htmlFor="fee-ppn-rate">PPN Included in Fees (%)</label>
                                            <input
                                                id="fee-ppn-rate"
                                                type="number"
                                                min={0.01}
                                                max={20}
                                                step={0.01}
                                                className="form-control"
                                                value={mappings.tax?.feePpnRate ?? 11}
                                                onChange={(e) => setFeeTax({ feePpnRate: Number(e.target.value) || undefined })}
                                            />
                                            <span className="integrations-field-hint">Effective rate in the fee amount: 11 for 12% PPN on DPP 11/12.</span>
                                        </div>
                                    </div>
                                )}
                            </div>}
                        </div>
                    )}

                    <div>
                        <label className="form-label">Settlement / Holding Account <span className="text-danger-600">*</span></label>
                        <SearchableSelect
                            options={bankOptions}
                            value={holdingAccountId}
                            onChange={(v) => { setHoldingAccountId(v); setErrors((er) => ({ ...er, holdingAccountId: '' })); setShowNewAccount(false); }}
                            placeholder="Select / leave blank to auto-create..."
                            footerAction={{ label: 'Add new account', onAction: () => { setShowNewAccount((v) => !v); setShowNewCustomer(false); } }}
                        />
                        {fieldErr('holdingAccountId')}
                        <span className="integrations-field-hint">Where platform funds are held before payout.</span>
                    </div>

                    {showNewAccount && (
                        <div className="rounded-lg border border-primary-200 bg-primary-50 p-3">
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-semibold text-primary-700 uppercase tracking-wide">New Account</span>
                                <button type="button" onClick={() => setShowNewAccount(false)} className="text-neutral-400 hover:text-neutral-600"><X size={14} /></button>
                            </div>
                            <Input placeholder="Account name *" value={newAccountName} onChange={(e) => { setNewAccountName(e.target.value); setNewAccountError(''); }} className="mb-2" />
                            <Input placeholder="Bank name (optional)" value={newAccountBank} onChange={(e) => setNewAccountBank(e.target.value)} className="mb-2" />
                            <Input placeholder="Account number (optional)" value={newAccountNumber} onChange={(e) => setNewAccountNumber(e.target.value)} className="mb-2" />
                            {newAccountError && <div className="form-feedback invalid-feedback mb-2">{newAccountError}</div>}
                            <Button text={createBankAccount.isPending ? 'Creating...' : 'Create & Select'} variant="primary" size="small" disabled={createBankAccount.isPending} onClick={handleQuickCreateAccount} />
                        </div>
                    )}

                    <div>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={mappings.vatInclusive}
                                onChange={(e) => setMapping('vatInclusive', e.target.checked)}
                            />
                            <span className="text-sm">Sale prices already include VAT.</span>
                        </label>
                    </div>

                    {!editShop && <div>
                        <label className="form-label">Import shipped orders</label>
                        <p className="text-sm text-neutral-600">Revenue and stock use the shipment date. For shipped or completed Shopee orders, the shipping-arranged date is used if no dispatch date is available. Unshipped and cancelled orders are excluded; returns are held for review.</p>
                    </div>

                    }
                    {!editShop && <div>
                        <label className="form-label">Default Customer <span className="text-danger-600">*</span></label>
                        <SearchableSelect
                            options={customerOptions}
                            value={customerId}
                            onChange={(v) => { setCustomerId(v); setErrors((er) => ({ ...er, customerId: '' })); setShowNewCustomer(false); }}
                            placeholder="Select customer..."
                            footerAction={{ label: 'Add new customer', onAction: () => { setShowNewCustomer((v) => !v); setShowNewAccount(false); } }}
                        />
                        {fieldErr('customerId')}
                    </div>

                    }
                    {showNewCustomer && (
                        <div className="rounded-lg border border-primary-200 bg-primary-50 p-3">
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-semibold text-primary-700 uppercase tracking-wide">New Customer</span>
                                <button type="button" onClick={() => setShowNewCustomer(false)} className="text-neutral-400 hover:text-neutral-600"><X size={14} /></button>
                            </div>
                            <Input placeholder="Customer name *" value={newCustomerName} onChange={(e) => { setNewCustomerName(e.target.value); setNewCustomerError(''); }} className="mb-2" />
                            {newCustomerError && <div className="form-feedback invalid-feedback mb-2">{newCustomerError}</div>}
                            <Button text={createCustomer.isPending ? 'Creating...' : 'Create & Select'} variant="primary" size="small" disabled={createCustomer.isPending} onClick={handleQuickCreateCustomer} />
                        </div>
                    )}
                </div>
            )}

            {/* ── Shipping & Fees ─────────────────────────────────────── */}
            {tab === 'shipping' && (
                <div className="space-y-3">
                    <p className="text-sm text-neutral-600">Map platform shipping line-items to your accounts. All optional — leave blank to skip.</p>
                    <div>
                        <label className="form-label">Buyer Shipping Revenue</label>
                        <SearchableSelect
                            options={revenueOptions}
                            value={mappings.shipping?.buyerShippingRevenueAccountId ?? ''}
                            onChange={(v) => setShipping('buyerShippingRevenueAccountId', v)}
                            placeholder="Select revenue account..."
                        />
                    </div>
                    <div>
                        <label className="form-label">Actual Shipping Cost</label>
                        <SearchableSelect
                            options={expenseOptions}
                            value={mappings.shipping?.actualShippingCostAccountId ?? ''}
                            onChange={(v) => setShipping('actualShippingCostAccountId', v)}
                            placeholder="Select expense account..."
                        />
                    </div>
                    <div>
                        <label className="form-label">Platform Shipping Subsidy</label>
                        <SearchableSelect
                            options={revenueOptions}
                            value={mappings.shipping?.platformShippingSubsidyAccountId ?? ''}
                            onChange={(v) => setShipping('platformShippingSubsidyAccountId', v)}
                            placeholder="Select revenue account..."
                        />
                    </div>
                    <div>
                        <label className="form-label">Shipping Insurance</label>
                        <SearchableSelect
                            options={expenseOptions}
                            value={mappings.shipping?.shippingInsuranceAccountId ?? ''}
                            onChange={(v) => setShipping('shippingInsuranceAccountId', v)}
                            placeholder="Select expense account..."
                        />
                    </div>
                    <div>
                        <label className="form-label">COD Fee</label>
                        <SearchableSelect
                            options={expenseOptions}
                            value={mappings.shipping?.codFeeAccountId ?? ''}
                            onChange={(v) => setShipping('codFeeAccountId', v)}
                            placeholder="Select expense account..."
                        />
                    </div>
                </div>
            )}

            {/* ── Others ──────────────────────────────────────────────── */}
            {tab === 'others' && (
                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="form-label">Refunds</label>
                            <p className="text-sm text-neutral-600">Use a linked sales return and refund credit note. Settlement matches that note and does not book another refund expense.</p>
                        </div>
                        <div>
                            <label className="form-label">Seller-borne Voucher</label>
                            <SearchableSelect
                                options={expenseOptions}
                                value={mappings.others?.sellerVoucherAccountId ?? ''}
                                onChange={(v) => setOther('sellerVoucherAccountId', v)}
                                placeholder="Select expense account..."
                            />
                        </div>
                        <div>
                            <label className="form-label">Platform-borne Voucher</label>
                            <SearchableSelect
                                options={revenueOptions}
                                value={mappings.others?.platformVoucherAccountId ?? ''}
                                onChange={(v) => setOther('platformVoucherAccountId', v)}
                                placeholder="Select revenue account..."
                            />
                        </div>
                        <div>
                            <label className="form-label">Coin Cashback</label>
                            <SearchableSelect
                                options={expenseOptions}
                                value={mappings.others?.coinCashbackAccountId ?? ''}
                                onChange={(v) => setOther('coinCashbackAccountId', v)}
                                placeholder="Select expense account..."
                            />
                        </div>
                        <div>
                            <label className="form-label">Rounding</label>
                            <SearchableSelect
                                options={roundingOptions}
                                value={mappings.others?.roundingAccountId ?? ''}
                                onChange={(v) => setOther('roundingAccountId', v)}
                                placeholder="Select account..."
                            />
                            <p className="mt-1 text-xs text-neutral-500">Settlement import posts payout differences of up to Rp 5 here instead of stopping the order.</p>
                        </div>
                    </div>
                    <div>
                        <label className="form-label">Notes</label>
                        <textarea
                            className="w-full min-h-[80px] px-3 py-2 rounded-md border border-neutral-300 bg-neutral-0 text-sm focus:border-primary-500 focus:outline-0"
                            value={mappings.others?.notes ?? ''}
                            onChange={(e) => setOther('notes', e.target.value)}
                            placeholder="Optional notes about this shop..."
                        />
                    </div>
                </div>
            )}

            <div className="integrations-modal-actions mt-6 pt-4 border-t border-neutral-200">
                <Button text="Cancel" variant="tertiary" onClick={requestClose} />
                <Button
                    text={saving ? 'Saving...' : 'Save Connection'}
                    variant="primary"
                    disabled={!canCreate || saving}
                    onClick={handleSave}
                />
            </div>
        </Modal>
    );
};

export default ConnectShopModal;
