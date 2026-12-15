import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Input from '../../components/UI/Input';
import Button from '../../components/UI/Button';
import SearchableSelect from '../../components/UI/SearchableSelect';
import type { Account, BankAccount, Bill, Vendor } from '../../types';

interface BillAdjustment {
    settlementAmount?: number;
    discount: number;
    penalty:  number;
}

interface APPaymentData {
    paymentNumber:    string;
    vendorId:         string;
    date:             string;
    method:           string;
    payFrom:          string;
    cashAccountId:    string;
    apAccountId:      string;
    discountAccountId: string;
    penaltyAccountId: string;
    reference:        string;
    selectedBills:    string[];
    adjustments:      Record<string, BillAdjustment>;
    totalAmount:      number;
}

interface PaymentLocationState {
    mode?: 'create' | 'edit' | 'view';
    paymentId?: string;
    /** Pre-select a vendor + bill when arriving from a bill's Pay button. */
    vendorId?: string;
    payBillId?: string;
}

interface SelectOption {
    value: string;
    label: string;
}

interface PaymentBreakdownRow {
    billId: string;
    amount: number;
    discount: number;
    penalty: number;
}

interface PostingPreviewLine {
    side: 'DR' | 'CR';
    accountId: string;
    amount: number;
}

type AccountFieldKey = 'cashAccountId' | 'apAccountId' | 'discountAccountId' | 'penaltyAccountId';
import StatusTag from '../../components/UI/StatusTag';
import ClosedPeriodBanner from '../../components/UI/ClosedPeriodBanner';
import { Calendar, CreditCard, FileText, Hash } from 'lucide-react';
import { useVendors, useBills, useAPPayments, useCreateAPPayment, useUpdateAPPayment } from '../../hooks/useAP';
import { useOutstandingDocuments } from '../../hooks/useDocumentSettlement';
import { paymentAllocation } from '../../utils/paymentAllocation';
import { useChartOfAccounts } from '../../hooks/useGL';
import { useBankAccounts } from '../../hooks/useBanking';
import { formatDateID, formatIDR } from '../../utils/formatters';
import FormPage from '../../components/Layout/FormPage';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import { resolveAccountDefaults, resolveBankLinkedAssetAccountId, selectPaymentCashAccounts } from '../../../lib/account-defaults';
import { businessToday } from '../../utils/businessDate';

const buildPaymentNo = (bankCode: string, dateStr?: string, seq = 1) => {
    const date = dateStr ? new Date(dateStr) : new Date();
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const seqStr = String(seq).padStart(6, '0');
    return `APP/${bankCode}/${yyyy}/${mm}/${seqStr}`;
};

interface APPaymentFormProps { recordId?: string; mode?: 'create' | 'edit' | 'view'; workspaceTabId?: string }

const PaymentForm = ({ recordId, mode: modeProp, workspaceTabId }: APPaymentFormProps = {}) => {
    const navigate = useNavigate();
    const closeSavedTab = useWorkspaceStore((s) => s.closeSavedTab);
    const location = useLocation();
    // In the workspace, identity comes from the owning tab (props). recordId is
    // a paymentId (edit), `bill:<billId>` (new payment for a bill), or null (new).
    const inWorkspace = workspaceTabId != null;
    const navState: PaymentLocationState = inWorkspace
        ? (recordId?.startsWith('bill:')
            ? { mode: 'create', payBillId: recordId.slice('bill:'.length) }
            : (recordId ? { mode: modeProp ?? 'edit', paymentId: recordId } : { mode: 'create' }))
        : ((location.state || {}) as PaymentLocationState);

    const { data: vendorsData, isLoading: vendorsLoading } = useVendors();
    const vendors = vendorsData?.data || [];

    const { data: billsData, isLoading: billsLoading } = useBills();

    const { data: chartOfAccounts = [], isLoading: chartOfAccountsLoading } = useChartOfAccounts();

    const { data: bankAccountsData = [], isLoading: bankAccountsLoading } = useBankAccounts();
    const bankAccounts = Array.isArray(bankAccountsData) ? bankAccountsData : [];
    const accountDefaultsConfig = useSettingsStore((s) => s.accountDefaults);

    const { data: apPaymentsData } = useAPPayments();
    const apPayments = apPaymentsData?.data ?? [];

    const createAPPayment = useCreateAPPayment();
    const updateAPPayment = useUpdateAPPayment();

    const [mode, setMode] = useState('create');

    const [paymentData, setPaymentData] = useState<APPaymentData>({
        paymentNumber: '',
        vendorId: '',
        date: businessToday(),
        method: 'Bank Transfer',
        payFrom: '',
        cashAccountId: '',
        apAccountId: '',
        discountAccountId: '',
        penaltyAccountId: '',
        reference: '',
        selectedBills: [],
        adjustments: {},
        totalAmount: 0
    });

    const candidates = useMemo(() => (billsData?.data || []).filter(b =>
        mode !== 'create' || (b.vendorId === paymentData.vendorId && ['Unpaid', 'Overdue'].includes(b.status))),
        [billsData?.data, mode, paymentData.vendorId]);
    const outstanding = useOutstandingDocuments('bill', candidates, mode === 'create');
    const bills = outstanding.documents;

    const [paymentTab, setPaymentTab] = useState('details');
    const [paymentNumberingMode, setPaymentNumberingMode] = useState('auto');
    const [paymentSeqByBank] = useState<Record<string, number>>({ BCA: 1, MANDIRI: 1, CASH: 1 });

    const accountMap = useMemo<Record<string, Account>>(() => {
        return chartOfAccounts.reduce<Record<string, Account>>((map, account) => {
            map[account.id] = account;
            return map;
        }, {});
    }, [chartOfAccounts]);

    const resolvedAccountDefaults = useMemo(
        () => resolveAccountDefaults(chartOfAccounts, accountDefaultsConfig),
        [chartOfAccounts, accountDefaultsConfig]
    );

    const resolvedCashAccountId = useMemo(
        () => resolveBankLinkedAssetAccountId(bankAccounts, chartOfAccounts, accountDefaultsConfig, paymentData.payFrom),
        [bankAccounts, chartOfAccounts, accountDefaultsConfig, paymentData.payFrom]
    );

    const apAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Liability');
    }, [chartOfAccounts]);

    const discountAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Revenue');
    }, [chartOfAccounts]);

    const penaltyAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Expense');
    }, [chartOfAccounts]);

    const cashAccountOptions = useMemo<Account[]>(() => {
        return selectPaymentCashAccounts(chartOfAccounts, bankAccounts, accountDefaultsConfig);
    }, [chartOfAccounts, bankAccounts, accountDefaultsConfig]);

    const getBankCode = (bankId: string) => {
        const bank = bankAccounts.find((item) => item.id === bankId);
        return bank?.code || bank?.bankName || 'BANK';
    };

    const paymentNoPreview = buildPaymentNo(
        getBankCode(paymentData.payFrom),
        paymentData.date,
        paymentSeqByBank[getBankCode(paymentData.payFrom)] || 1
    );

    const formatAccountOption = (accountId: string) => {
        const account = accountMap[accountId];
        return account ? `${account.code} - ${account.name}` : 'Unknown account';
    };

    const isAccountLegacy = (accountId: string) => {
        const account = accountMap[accountId];
        return !account || !account.isActive || !account.isPostable;
    };

    useEffect(() => {
        if (!paymentData.payFrom && bankAccounts[0]?.id) {
            setPaymentData((prev) => ({ ...prev, payFrom: prev.payFrom || bankAccounts[0].id }));
        }
    }, [bankAccounts, paymentData.payFrom]);

    useEffect(() => {
        setPaymentData((prev) => {
            let changed = false;
            const next = { ...prev };

            if (!next.cashAccountId && resolvedCashAccountId) {
                next.cashAccountId = resolvedCashAccountId;
                changed = true;
            }
            if (!next.apAccountId && resolvedAccountDefaults.apControl) {
                next.apAccountId = resolvedAccountDefaults.apControl;
                changed = true;
            }
            if (!next.discountAccountId && resolvedAccountDefaults.apDiscount) {
                next.discountAccountId = resolvedAccountDefaults.apDiscount;
                changed = true;
            }
            if (!next.penaltyAccountId && resolvedAccountDefaults.apPenalty) {
                next.penaltyAccountId = resolvedAccountDefaults.apPenalty;
                changed = true;
            }

            return changed ? next : prev;
        });
    }, [resolvedCashAccountId, resolvedAccountDefaults]);

    useEffect(() => {
        const state = navState;
        const isExistingPayment = Boolean(state.paymentId);
        if (isExistingPayment || !resolvedCashAccountId) return;
        setPaymentData((prev) => (prev.cashAccountId === resolvedCashAccountId ? prev : { ...prev, cashAccountId: resolvedCashAccountId }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navState.paymentId, resolvedCashAccountId]);

    useEffect(() => {
        const state = navState;
        if (state.mode) setMode(state.mode);

        if (state.payBillId) {
            const bill = bills.find((b) => b.id === state.payBillId);
            setPaymentNumberingMode('auto');
            setPaymentData((prev) => ({
                ...prev,
                vendorId: state.vendorId || bill?.vendorId || prev.vendorId,
                selectedBills: [state.payBillId as string],
                totalAmount: Number(bill?.amount ?? prev.totalAmount ?? 0),
            }));
            return;
        }

        if (state.paymentId) {
            const found = apPayments.find((p) => p.id === state.paymentId || p._id === state.paymentId);
            if (!found) return;
            setPaymentNumberingMode('manual');
            setPaymentData({
                paymentNumber: found.id,
                vendorId: found.vendorId,
                date: found.date,
                method: found.method,
                payFrom: found.bankId,
                cashAccountId:
                    found.cashAccountId || found.depositAccountId ||
                    resolveBankLinkedAssetAccountId(bankAccounts, chartOfAccounts, accountDefaultsConfig, found.bankId) ||
                    resolvedAccountDefaults.bankAsset,
                apAccountId: found.apAccountId || resolvedAccountDefaults.apControl,
                discountAccountId: found.discountAccountId || resolvedAccountDefaults.apDiscount,
                penaltyAccountId: found.penaltyAccountId || resolvedAccountDefaults.apPenalty,
                reference: found.reference || '',
                selectedBills: (found.allocations || []).flatMap(a => {
                    const bill = bills.find(b => b._id === a.billId || b.id === a.billId);
                    return bill ? [bill.id] : [];
                }),
                adjustments: Object.fromEntries((found.allocations || []).flatMap(a => {
                    const bill = bills.find(b => b._id === a.billId || b.id === a.billId);
                    return bill ? [[bill.id, { settlementAmount: Number(a.amountApplied) + Number(a.discountAmount), discount: Number(a.discountAmount), penalty: Number(a.penaltyAmount) }]] : [];
                })),
                totalAmount: found.amount
            });
            return;
        }

        setPaymentNumberingMode('auto');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navState.paymentId, navState.payBillId, navState.mode, apPayments, bills, bankAccounts, chartOfAccounts, accountDefaultsConfig, resolvedAccountDefaults]);

    useEffect(() => {
        let total = 0;
        paymentData.selectedBills.forEach((billId) => {
            const bill = bills.find((item) => item.id === billId);
            if (!bill) return;
            const adjustment = paymentData.adjustments[billId] || { discount: 0, penalty: 0 };
            total += paymentAllocation(Number(bill.amount || 0), adjustment).cash;
        });
        setPaymentData((prev) => (prev.totalAmount === total ? prev : { ...prev, totalAmount: total }));
    }, [paymentData.selectedBills, paymentData.adjustments, bills]);

    const vendorOptions = vendors.map((vendor): SelectOption => ({ value: vendor.id, label: vendor.name }));
    const bankOptions = bankAccounts.map((bank): SelectOption => ({ value: bank.id, label: bank.name }));
    const methodOptions: SelectOption[] = [
        { value: 'Bank Transfer', label: 'Bank Transfer' },
        { value: 'Check', label: 'Check' },
        { value: 'Cash', label: 'Cash' }
    ];

    const vendorBills = useMemo<Bill[]>(() => {
        return bills.filter((bill) => {
            if (!paymentData.vendorId || bill.vendorId !== paymentData.vendorId) return false;
            return bill.status !== 'Paid';
        });
    }, [paymentData.vendorId, bills]);

    const paymentBreakdown = useMemo(() => {
        const selected = paymentData.selectedBills
            .map((billId): PaymentBreakdownRow | null => {
                const bill = bills.find((item) => item.id === billId);
                if (!bill) return null;
                const adjustment = paymentData.adjustments[billId] || { discount: 0, penalty: 0 };
                const allocation = paymentAllocation(Number(bill.amount || 0), adjustment);
                return {
                    billId,
                    amount: allocation.settlement,
                    discount: allocation.discount,
                    penalty: allocation.penalty
                };
            })
            .filter((row): row is PaymentBreakdownRow => Boolean(row));

        const billAmount = selected.reduce((sum, row) => sum + row.amount, 0);
        const discountAmount = selected.reduce((sum, row) => sum + row.discount, 0);
        const penaltyAmount = selected.reduce((sum, row) => sum + row.penalty, 0);
        const cashAmount = billAmount - discountAmount + penaltyAmount;

        return { billAmount, discountAmount, penaltyAmount, cashAmount };
    }, [paymentData.selectedBills, paymentData.adjustments, bills]);

    const postingPreview = useMemo<PostingPreviewLine[]>(() => {
        const lines: PostingPreviewLine[] = [
            { side: 'DR', accountId: paymentData.apAccountId, amount: paymentBreakdown.billAmount },
            { side: 'CR', accountId: paymentData.cashAccountId, amount: paymentBreakdown.cashAmount }
        ];

        if (paymentBreakdown.discountAmount > 0) {
            lines.push({ side: 'CR', accountId: paymentData.discountAccountId, amount: paymentBreakdown.discountAmount });
        }
        if (paymentBreakdown.penaltyAmount > 0) {
            lines.push({ side: 'DR', accountId: paymentData.penaltyAccountId, amount: paymentBreakdown.penaltyAmount });
        }

        return lines;
    }, [
        paymentData.apAccountId,
        paymentData.cashAccountId,
        paymentData.discountAccountId,
        paymentData.penaltyAccountId,
        paymentBreakdown.billAmount,
        paymentBreakdown.cashAmount,
        paymentBreakdown.discountAmount,
        paymentBreakdown.penaltyAmount
    ]);

    const handleVendorChange = (vendorId: string) => {
        const vendor = vendors.find((item) => item.id === vendorId);
        setPaymentData((prev) => ({
            ...prev,
            vendorId,
            apAccountId: vendor?.defaultApAccountId || prev.apAccountId,
            selectedBills: [],
            adjustments: {},
            totalAmount: 0
        }));
    };

    const toggleBillSelection = (billId: string) => {
        setPaymentData((prev) => {
            const selected = prev.selectedBills.includes(billId)
                ? prev.selectedBills.filter((id) => id !== billId)
                : [...prev.selectedBills, billId];
            return { ...prev, selectedBills: selected };
        });
    };

    const handleAdjustmentChange = (billId: string, field: keyof BillAdjustment, value: string) => {
        const normalized = Number(value);
        setPaymentData((prev) => ({
            ...prev,
            adjustments: {
                ...prev.adjustments,
                [billId]: {
                    ...prev.adjustments[billId],
                    [field]: normalized
                }
            }
        }));
    };

    const fcBase = 'w-full h-10 px-3 rounded-md border border-neutral-300 bg-neutral-0 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 focus:shadow-[0_0_0_3px_var(--color-primary-100)] disabled:bg-neutral-100 disabled:text-neutral-500 disabled:cursor-not-allowed';
    const fcSmInline = 'w-full h-8 px-2 rounded border border-neutral-300 bg-neutral-0 text-sm text-right focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100 disabled:cursor-not-allowed';

    const renderAccountField = (label: string, key: AccountFieldKey, options: Account[], disabled = false) => {
        if (isAccountLegacy(paymentData[key])) {
            return (
                <div>
                    <label className="form-label">{label}</label>
                    <div className="journal-account-legacy">
                        <span>{formatAccountOption(paymentData[key])}</span>
                        <span className="coa-state-badge coa-state-archived">Legacy / Inactive</span>
                    </div>
                </div>
            );
        }

        return (
            <div>
                <label className="form-label">{label}</label>
                <select
                    className={fcBase}
                    value={paymentData[key]}
                    onChange={(event) => setPaymentData((prev) => ({ ...prev, [key]: event.target.value }))}
                    disabled={mode === 'view' || disabled}
                >
                    {options.map((account) => (
                        <option key={account.id} value={account.id}>
                            {account.code} - {account.name}
                        </option>
                    ))}
                </select>
            </div>
        );
    };

    const handleSave = async (saveAsDraft = false) => {
        if (paymentData.selectedBills.some(id => {
            const bill = bills.find(b => b.id === id);
            return !bill || !paymentAllocation(Number(bill.amount), paymentData.adjustments[id] || { discount: 0, penalty: 0 }).valid;
        })) {
            window.alert('Enter a positive settlement within each bill’s remaining balance. Discounts cannot exceed the settlement; fees must be non-negative.');
            return;
        }
        if (!paymentData.vendorId) {
            window.alert('Select a vendor before saving payment.');
            return;
        }

        if (paymentData.selectedBills.length === 0) {
            window.alert('Select at least one bill before saving payment.');
            return;
        }

        if (Number(paymentData.totalAmount || 0) <= 0) {
            window.alert('Payment total must be greater than zero.');
            return;
        }

        const invalidPostingAccounts = postingPreview
            .filter((line) => Number(line.amount || 0) > 0 && isAccountLegacy(line.accountId))
            .map((line) => formatAccountOption(line.accountId));
        if (invalidPostingAccounts.length > 0) {
            window.alert(`Cannot save AP payment. Posting account is inactive/legacy:\n- ${invalidPostingAccounts.join('\n- ')}`);
            return;
        }

        // Allocations carry the bills' DB ids (row ids are display numbers).
        const allocations = paymentData.selectedBills
            .map((billId) => {
                const bill = bills.find((item) => item.id === billId);
                if (!bill) return null;
                const adjustment = paymentData.adjustments[billId] || { discount: 0, penalty: 0 };
                const allocation = paymentAllocation(Number(bill.amount || 0), adjustment);
                return {
                    billId: bill._id || bill.id,
                    amountApplied: allocation.amountApplied,
                    discountAmount: allocation.discount,
                    penaltyAmount: allocation.penalty,
                };
            })
            .filter((row): row is NonNullable<typeof row> => row !== null);

        const newPayment = {
            vendorId: paymentData.vendorId,
            date: paymentData.date,
            method: paymentData.method,
            ...(paymentData.payFrom && { bankAccountId: paymentData.payFrom }),
            ...(paymentData.cashAccountId && { cashAccountId: paymentData.cashAccountId }),
            ...(paymentData.apAccountId && { apAccountId: paymentData.apAccountId }),
            ...(paymentData.discountAccountId && { discountAccountId: paymentData.discountAccountId }),
            ...(paymentData.penaltyAccountId && { penaltyAccountId: paymentData.penaltyAccountId }),
            ...(paymentData.reference && { reference: paymentData.reference }),
            totalAmount: paymentData.totalAmount,
            allocations,
            status: (saveAsDraft ? 'Draft' : 'Completed') as 'Draft' | 'Completed',
        };

        try {
            if (mode === 'edit' && paymentData.paymentNumber) {
                // The row id shown to the user is the payment number; the update
                // endpoint keys off the DB id (`_id`), so resolve it here.
                const existing = apPayments.find((p) => p.id === paymentData.paymentNumber || p._id === paymentData.paymentNumber);
                await updateAPPayment.mutateAsync({ id: existing?._id || paymentData.paymentNumber, ...newPayment });
            } else {
                await createAPPayment.mutateAsync(newPayment);
            }
            if (workspaceTabId) closeSavedTab(workspaceTabId);
            else navigate('/ap/payments');
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Unknown error';
            window.alert(`Failed to save payment: ${message}`);
        }
    };

    const isPending = createAPPayment.isPending || updateAPPayment.isPending || outstanding.isLoading || outstanding.isError;
    const isPageLoading =
        vendorsLoading ||
        billsLoading ||
        chartOfAccountsLoading ||
        bankAccountsLoading;

    return (
        <FormPage
            containerClassName="ap-module"
            title="Bill Payment"
            backTo="/ap/payments"
            isLoading={isPageLoading}
            actions={
                <>
                    {mode !== 'view' && (
                        <Button
                            text={isPending ? 'Saving...' : 'Save Draft'}
                            variant="secondary"
                            onClick={() => { void handleSave(true); }}
                            disabled={isPending}
                        />
                    )}
                    <Button
                        text={mode === 'view' ? 'Close' : isPending ? 'Saving...' : 'Save Payment'}
                        variant="primary"
                        onClick={mode === 'view' ? () => navigate('/ap/payments') : () => { void handleSave(false); }}
                        disabled={isPending}
                    />
                </>
            }
        >
            <div className="module-status-strip">
                <div className="module-status-meta">
                    <div className="module-status-number">{paymentData.paymentNumber || 'Auto-numbered'}</div>
                    <StatusTag status={mode === 'view' ? 'Completed' : 'Draft'} label={mode === 'view' ? 'Completed' : 'Draft'} />
                </div>
                <div className="module-status-total">{formatIDR(paymentData.totalAmount)}</div>
            </div>

            {mode !== 'view' && <ClosedPeriodBanner date={paymentData.date} className="mb-4" />}
            {outstanding.isError && <p role="alert">Could not load outstanding balances. Reload before saving a payment.</p>}

            <div className="invoice-tabs module-tabs module-tabs-spaced">
                <button className={`invoice-tab ${paymentTab === 'details' ? 'active' : ''}`} onClick={() => setPaymentTab('details')}>Payment Details</button>
                <button className={`invoice-tab ${paymentTab === 'bills' ? 'active' : ''}`} onClick={() => setPaymentTab('bills')}>Bills</button>
            </div>

            {paymentTab === 'details' ? (
                <div className="invoice-panel">
                    <div className="grid-12 form-grid-start">
                        <div className="col-span-4">
                            <label className="form-label">Vendor</label>
                            <SearchableSelect className="mb-0" options={vendorOptions} value={paymentData.vendorId} onChange={handleVendorChange} placeholder="Select vendor..." disabled={mode === 'view'} />
                        </div>
                        <div className="col-span-2">
                            <label className="form-label form-label-icon"><Calendar size={14} /> Payment Date</label>
                            <Input className="mb-0" type="date" value={paymentData.date} onChange={(event) => setPaymentData((prev) => ({ ...prev, date: event.target.value }))} disabled={mode === 'view'} />
                        </div>
                        <div className="col-span-2">
                            <label className="form-label">Method</label>
                            <SearchableSelect className="mb-0" options={methodOptions} value={paymentData.method} onChange={(value) => setPaymentData((prev) => ({ ...prev, method: value }))} placeholder="Select method..." disabled={mode === 'view'} />
                        </div>
                        <div className="col-span-4">
                            <label className="form-label form-label-icon"><Hash size={14} /> Payment #</label>
                            <div className="numbering-row">
                                <select className="h-10 px-2 rounded-md border border-neutral-300 bg-neutral-0 text-sm focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100 disabled:cursor-not-allowed w-[90px] shrink-0" value={paymentNumberingMode} onChange={(event) => setPaymentNumberingMode(event.target.value)} disabled={mode === 'view'}>
                                    <option value="auto">Auto</option>
                                    <option value="manual">Manual</option>
                                </select>
                                <Input className="mb-0" value={paymentData.paymentNumber} onChange={(event) => setPaymentData((prev) => ({ ...prev, paymentNumber: event.target.value }))} disabled={mode === 'view' || paymentNumberingMode === 'auto'} placeholder={paymentNoPreview} />
                            </div>
                            {paymentNumberingMode === 'auto' ? (
                                <div className="numbering-preview">Number is assigned when saved</div>
                            ) : null}
                        </div>

                        <div className="col-span-6">
                            <label className="form-label form-label-icon"><CreditCard size={14} /> Pay From</label>
                            <SearchableSelect className="mb-0" options={bankOptions} value={paymentData.payFrom} onChange={(value) => setPaymentData((prev) => ({ ...prev, payFrom: value }))} placeholder="Select bank account..." disabled={mode === 'view'} />
                        </div>
                        <div className="col-span-6">
                            <label className="form-label form-label-icon"><FileText size={14} /> Reference / Memo</label>
                            <Input className="mb-0" value={paymentData.reference} onChange={(event) => setPaymentData((prev) => ({ ...prev, reference: event.target.value }))} placeholder="e.g. transfer reference" disabled={mode === 'view'} />
                        </div>

                        <div className="col-span-3">{renderAccountField('A/P Account (DR)', 'apAccountId', apAccountOptions)}</div>
                        <div className="col-span-3">{renderAccountField('Cash/Bank Account (CR)', 'cashAccountId', cashAccountOptions)}</div>
                        <div className="col-span-3">{renderAccountField('Discount Account (CR)', 'discountAccountId', discountAccountOptions, paymentBreakdown.discountAmount <= 0)}</div>
                        <div className="col-span-3">{renderAccountField('Penalty Account (DR)', 'penaltyAccountId', penaltyAccountOptions, paymentBreakdown.penaltyAmount <= 0)}</div>

                        <div className="col-span-12">
                            <label className="form-label">Posting Preview</label>
                            <div className="panel-box">
                                <table className="bill-posting-table">
                                    <thead>
                                        <tr>
                                            <th>Side</th>
                                            <th>Account</th>
                                            <th className="text-right">Amount</th>
                                            <th className="text-right">Amount to settle</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {postingPreview.map((line, index) => (
                                            <tr key={`${line.side}-${line.accountId}-${index}`}>
                                                <td>{line.side}</td>
                                                <td>
                                                    {formatAccountOption(line.accountId)}
                                                    {isAccountLegacy(line.accountId) ? <span className="coa-state-badge coa-state-archived posting-legacy-badge">Legacy / Inactive</span> : null}
                                                </td>
                                                <td className="text-right">{formatIDR(line.amount)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                <div className="invoice-panel panel-no-padding">
                    <div className="panel-section-title">Open Bills</div>
                    <p className="px-4 py-2 text-sm text-neutral-600">Choose the balance to settle now. Cash payment equals that amount minus the discount, plus any fee.</p>
                    {paymentData.vendorId ? (
                        vendorBills.length > 0 ? (
                            <div className="panel-table-wrap">
                                <table className="module-table">
                                    <thead>
                                        <tr>
                                            <th className="text-center"> </th>
                                            <th>Bill</th>
                                            <th>Date</th>
                                            <th className="text-right">Amount</th>
                                            <th className="text-right">Discount</th>
                                            <th className="text-right">Penalty</th>
                                            <th className="text-right">Cash payment</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {vendorBills.map((bill) => {
                                            const selected = paymentData.selectedBills.includes(bill.id);
                                            const adjustment = paymentData.adjustments[bill.id] || { discount: 0, penalty: 0 };
                                            const allocation = paymentAllocation(Number(bill.amount || 0), adjustment);
                                            return (
                                                <tr key={bill.id} className={`row-border ${selected ? 'row-selected' : ''}`}>
                                                    <td className="text-center"><input type="checkbox" checked={selected} onChange={() => toggleBillSelection(bill.id)} disabled={mode === 'view'} /></td>
                                                    <td>{bill.id}</td>
                                                    <td className="text-neutral-600">{formatDateID(bill.date)}</td>
                                                    <td className="text-right">{formatIDR(bill.amount)}</td>
                                                    <td className="compact">{selected ? <input type="number" min="0" max={bill.amount} step="0.01" aria-label={`Amount to settle for ${bill.id}`} className={fcSmInline} value={adjustment.settlementAmount ?? bill.amount} onChange={event => handleAdjustmentChange(bill.id, 'settlementAmount', event.target.value)} disabled={mode === 'view'} /> : null}</td>
                                                    <td className="compact">{selected ? <input type="number" min="0" step="0.01" aria-label={`Discount for ${bill.id}`} className={fcSmInline} value={adjustment.discount || ''} onChange={(event) => handleAdjustmentChange(bill.id, 'discount', event.target.value)} disabled={mode === 'view'} /> : null}</td>
                                                    <td className="compact">{selected ? <input type="number" min="0" step="0.01" aria-label={`Fee for ${bill.id}`} className={fcSmInline} value={adjustment.penalty || ''} onChange={(event) => handleAdjustmentChange(bill.id, 'penalty', event.target.value)} disabled={mode === 'view'} /> : null}</td>
                                                    <td className="text-right text-strong">{selected ? formatIDR(allocation.cash) : '-'}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <div className="module-empty-state module-empty-state-lg">No open bills found for selected vendor.</div>
                        )
                    ) : (
                        <div className="module-empty-state module-empty-state-lg">Select a vendor first.</div>
                    )}
                </div>
            )}
        </FormPage>
    );
};

export default PaymentForm;
