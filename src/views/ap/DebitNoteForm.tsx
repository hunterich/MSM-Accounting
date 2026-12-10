import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Button from '../../components/UI/Button';
import Input from '../../components/UI/Input';
import { translate } from '../../i18n/language';
import { useLanguageStore } from '../../stores/useLanguageStore';
import StatusTag from '../../components/UI/StatusTag';
import type { Account, RawPurchaseReturn } from '../../types';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import { MoneyDecimal, roundMoneyDecimal } from '../../../lib/money-decimal';

interface DebitNoteLine {
    lineKey?:    string;
    description: string;
    qtyReturn:   number | string;
    unit:        string;
    price:       number | string;
    lineTotal?:  number | string;
}

interface DebitNoteFormData {
    /** DB id of a saved note — the key updates are addressed to. */
    debitId:             string;
    /** Server-assigned document number, for display. */
    debitNumber:         string;
    debitDate:           string;
    /** The purchase return's id — this is what the API links the note to. */
    linkedReturnId:      string;
    /** The purchase return's human number, for display only. */
    linkedReturnNumber:  string;
    vendorId:            string;
    vendorName:          string;
    sourceBillId:        string;
    settlementType:      string;
    settlementRef:       string;
    refundBankId:        string;
    refundMethod:        string;
    settlementAccountId: string;
    apAccountId:         string;
    returnAccountId:     string;
    taxAccountId:        string;
    note:                string;
    amount:              number | string;
    recordedTaxAmount:   number | string;
    lines:               DebitNoteLine[];
    applyTax:            boolean;
    taxIncluded:         boolean;
    taxRate:             number;
}
import { useBankAccounts } from '../../hooks/useBanking';
import { useBills } from '../../hooks/useAP';
import { useChartOfAccounts } from '../../hooks/useGL';
import { useDebitNotes, usePurchaseReturns, useCreateDebitNote, useUpdateDebitNote, type DebitNoteInput } from '../../hooks/useReturns';
import { formatDateID, formatIDR } from '../../utils/formatters';
import FormPage from '../../components/Layout/FormPage';
import { useSettingsStore } from '../../stores/useSettingsStore';
import PrintPreviewModal from '../../components/UI/PrintPreviewModal';
import ClosedPeriodBanner from '../../components/UI/ClosedPeriodBanner';
import NotePrintTemplate from '../../components/print/NotePrintTemplate';
import { resolveAccountDefaults, resolveBankLinkedAssetAccountId } from '../../../lib/account-defaults';
import { businessToday } from '../../utils/businessDate';

interface DebitNoteLocationState {
    returnDraft?: RawPurchaseReturn;
    debitId?: string;
    mode?: 'create' | 'edit' | 'view';
}

interface PostingPreviewLine {
    side: 'DR' | 'CR';
    accountId: string;
    amount: number;
}

interface SelectOption {
    value: string;
    label: string;
}

type AccountFieldKey = 'apAccountId' | 'returnAccountId' | 'taxAccountId' | 'settlementAccountId';

const buildDebitNo = (dateStr?: string, seq = 1) => {
    const date = dateStr ? new Date(dateStr) : new Date();
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    return `DBN/${yyyy}/${mm}/${String(seq).padStart(5, '0')}`;
};

function legacyReturnTotals(draft: RawPurchaseReturn) {
    const subtotal = (draft.lines ?? []).reduce((sum, line) => sum.plus(line.lineTotal ??
        roundMoneyDecimal(new MoneyDecimal(line.qtyReturn ?? 0).mul(line.price ?? 0))), new MoneyDecimal(0));
    const rate = new MoneyDecimal(draft.taxRate ?? 0).div(100);
    const taxAmount = draft.applyTax ? roundMoneyDecimal(subtotal.mul(rate).div(draft.taxIncluded ? rate.plus(1) : 1)) : new MoneyDecimal(0);
    return { totalAmount: (draft.taxIncluded ? subtotal : subtotal.plus(taxAmount)).toFixed(2), taxAmount: taxAmount.toFixed(2) };
}

interface DebitNoteFormProps { recordId?: string; mode?: string; workspaceTabId?: string }

const DebitNoteForm = ({ recordId, mode: modeProp, workspaceTabId }: DebitNoteFormProps = {}) => {
    const language = useLanguageStore(state => state.language) ?? 'en';
    const navigate = useNavigate();
    const location = useLocation();
    // In the workspace, identity comes from the owning tab (props), not router state.
    const inWorkspace = workspaceTabId != null;
    const { data: bankAccounts = [], isLoading: bankAccountsLoading } = useBankAccounts();
    const { data: billsData, isLoading: billsLoading } = useBills();
    const bills = useMemo(() => billsData?.data ?? [], [billsData]);
    const { data: chartOfAccounts = [], isLoading: chartOfAccountsLoading } = useChartOfAccounts({ withControlFlags: 1 });
    const { data: dnData, isLoading: debitNotesLoading } = useDebitNotes();
    const debitNotes = useMemo(() => dnData?.data ?? [], [dnData]);
    const { data: prData, isLoading: purchaseReturnsLoading } = usePurchaseReturns();
    const purchaseReturns = useMemo(() => prData?.data ?? [], [prData]);
    const accountDefaultsConfig = useSettingsStore((s) => s.accountDefaults);
    const company = useSettingsStore((s) => s.companyInfo);
    const printSettings = useSettingsStore((s) => s.printSettings);
    const [isPrintOpen, setIsPrintOpen] = useState(false);
    const createDebitNote = useCreateDebitNote();
    const updateDebitNoteMutation = useUpdateDebitNote();
    // A debit note spawned by a just-saved purchase return arrives through the
    // owning tab's draft: router state does not survive the workspace shell, and
    // the prefill is a whole payload that cannot ride in the URL.
    const draftSeed = useWorkspaceStore((s) =>
        (workspaceTabId ? s.tabs.find((t) => t.id === workspaceTabId)?.draft : undefined) as
            | { returnDraft?: RawPurchaseReturn }
            | undefined,
    );
    const state = (inWorkspace
        ? { mode: modeProp ?? 'edit', debitId: recordId, returnDraft: draftSeed?.returnDraft }
        : (location.state || {})) as DebitNoteLocationState;
    const mode = state.mode || 'create';
    const isView = mode === 'view';
    const resolvedAccountDefaults = useMemo(
        () => resolveAccountDefaults(chartOfAccounts, accountDefaultsConfig),
        [chartOfAccounts, accountDefaultsConfig]
    );

    const [numberingMode, setNumberingMode] = useState('auto');
    const [formData, setFormData] = useState<DebitNoteFormData>({
        debitId: '',
        debitNumber: '',
        debitDate: businessToday(),
        linkedReturnId: '',
        linkedReturnNumber: '',
        vendorId: '',
        vendorName: '',
        sourceBillId: '',
        settlementType: 'Apply to Bill',
        settlementRef: '',
        refundBankId: '',
        refundMethod: 'Bank Transfer',
        settlementAccountId: '',
        apAccountId: '',
        returnAccountId: '',
        taxAccountId: '',
        note: '',
        amount: 0,
        recordedTaxAmount: 0,
        lines: [],
        applyTax: true,
        taxIncluded: false,
        taxRate: 11
    });

    const accountMap = useMemo<Record<string, Account>>(() => {
        return chartOfAccounts.reduce<Record<string, Account>>((map, account) => {
            map[account.id] = account;
            return map;
        }, {});
    }, [chartOfAccounts]);

    const apAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Liability');
    }, [chartOfAccounts]);

    const returnAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter(
            (account) =>
                account.isActive && account.isPostable && (account.type === 'Expense' || account.type === 'Asset')
        );
    }, [chartOfAccounts]);

    const taxAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Asset');
    }, [chartOfAccounts]);

    const settlementAccountOptions = useMemo<Account[]>(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Asset' &&
            !account.isPartyControlAccount && account.id !== formData.apAccountId);
    }, [chartOfAccounts, formData.apAccountId]);

    useEffect(() => {
        if (state.returnDraft) {
            const draft = state.returnDraft;
            const legacy = draft.totalAmount == null || draft.taxAmount == null ? legacyReturnTotals(draft) : null;
            // The seed carries the bill's DB key; `Bill.id` on the client is the
            // bill number, so match on either.
            const sourceBill = bills.find((item) => item.id === draft.billId || item._id === draft.billId);
            setNumberingMode('auto');
            setFormData((prev) => ({
                ...prev,
                debitDate: draft.returnDate?.slice(0, 10) || prev.debitDate,
                linkedReturnId: draft.id || '',
                linkedReturnNumber: draft.number || '',
                vendorId: draft.vendorId || '',
                vendorName: sourceBill?.vendor || '',
                sourceBillId: draft.billId || '',
                settlementRef: '',
                apAccountId: draft.apAccountId || prev.apAccountId || resolvedAccountDefaults.apControl,
                returnAccountId: draft.returnAccountId || prev.returnAccountId || resolvedAccountDefaults.apReturn,
                taxAccountId: draft.taxAccountId || prev.taxAccountId || resolvedAccountDefaults.apTax,
                amount: draft.totalAmount ?? legacy?.totalAmount ?? 0,
                recordedTaxAmount: draft.taxAmount ?? legacy?.taxAmount ?? 0,
                lines: (draft.lines ?? []).map(line => ({
                    description: line.description ?? '', qtyReturn: line.qtyReturn ?? 0,
                    unit: line.unit || 'PCS', price: line.price ?? 0, lineKey: line.lineKey ?? undefined,
                    lineTotal: line.lineTotal ?? undefined,
                })),
                applyTax: draft.applyTax ?? false,
                taxIncluded: draft.taxIncluded ?? false,
                taxRate: Number(draft.taxRate ?? 0),
            }));
            return;
        }

        if (state.debitId) {
            const found = debitNotes.find((item) => item.id === state.debitId);
            if (!found) return;
            const linkedReturn = purchaseReturns.find((item) => item.id === found.returnId);
            setNumberingMode('manual');
            setFormData((prev) => ({
                ...prev,
                debitId: found.id,
                debitNumber: found.number,
                debitDate: found.date,
                linkedReturnId: found.returnId,
                linkedReturnNumber: found.returnNumber || linkedReturn?.number || '',
                vendorId: found.vendorId,
                vendorName: found.vendorName,
                sourceBillId: found.sourceBillId,
                settlementType: found.settlementType,
                settlementRef: found.settlementRef || '',
                settlementAccountId: found.settlementAccountId || prev.settlementAccountId || resolvedAccountDefaults.bankAsset,
                apAccountId: found.apAccountId || prev.apAccountId || resolvedAccountDefaults.apControl,
                returnAccountId: found.returnAccountId || prev.returnAccountId || resolvedAccountDefaults.apReturn,
                taxAccountId: found.taxAccountId || prev.taxAccountId || resolvedAccountDefaults.apTax,
                amount: found.amount,
                recordedTaxAmount: found.taxAmount,
                lines: linkedReturn?.lines || [],
                applyTax: found.applyTax,
                taxIncluded: linkedReturn?.taxIncluded ?? false,
                taxRate: linkedReturn?.taxRate ?? 11
            }));
        }
    }, [state.returnDraft, state.debitId, bills, debitNotes, purchaseReturns, resolvedAccountDefaults]);

    useEffect(() => {
        if (state.debitId) return;
        if (formData.settlementType !== 'Refund from Vendor') return;
        const mappedAccountId = resolveBankLinkedAssetAccountId(bankAccounts, chartOfAccounts, accountDefaultsConfig, formData.refundBankId);
        if (!mappedAccountId) return;
        setFormData((prev) => (prev.settlementAccountId === mappedAccountId ? prev : { ...prev, settlementAccountId: mappedAccountId }));
    }, [state.debitId, formData.refundBankId, formData.settlementType, bankAccounts, chartOfAccounts, accountDefaultsConfig]);

    useEffect(() => {
        if (!formData.refundBankId && bankAccounts[0]?.id) {
            setFormData((prev) => ({ ...prev, refundBankId: prev.refundBankId || bankAccounts[0].id }));
        }
    }, [bankAccounts, formData.refundBankId]);

    useEffect(() => {
        if (state.debitId) return;
        setFormData((prev) => {
            let changed = false;
            const next = { ...prev };

            if (!next.settlementAccountId && resolvedAccountDefaults.bankAsset) {
                next.settlementAccountId = resolvedAccountDefaults.bankAsset;
                changed = true;
            }
            if (!next.apAccountId && resolvedAccountDefaults.apControl) {
                next.apAccountId = resolvedAccountDefaults.apControl;
                changed = true;
            }
            if (!next.returnAccountId && resolvedAccountDefaults.apReturn) {
                next.returnAccountId = resolvedAccountDefaults.apReturn;
                changed = true;
            }
            if (!next.taxAccountId && resolvedAccountDefaults.apTax) {
                next.taxAccountId = resolvedAccountDefaults.apTax;
                changed = true;
            }

            return changed ? next : prev;
        });
    }, [state.debitId, resolvedAccountDefaults]);

    const debitNoPreview = useMemo(() => buildDebitNo(formData.debitDate, debitNotes.length + 1), [formData.debitDate, debitNotes.length]);

    const openBillsForVendor = useMemo<SelectOption[]>(() => {
        if (!formData.vendorId) return [];
        return bills
            .filter((bill) => bill.vendorId === formData.vendorId)
            .filter((bill) => bill.status !== 'Paid')
            .map((bill) => ({ value: bill.id, label: `${bill.id} • ${formatDateID(bill.date)} • ${formatIDR(bill.amount)}` }));
    }, [bills, formData.vendorId]);

    const totals = useMemo(() => {
        const total = roundMoneyDecimal(formData.amount);
        const taxAmount = roundMoneyDecimal(formData.applyTax ? formData.recordedTaxAmount : 0);
        return { subtotal: total.minus(taxAmount).toNumber(), taxAmount: taxAmount.toNumber(), total: total.toNumber() };
    }, [formData.amount, formData.applyTax, formData.recordedTaxAmount]);

    const formatAccountOption = (accountId: string) => {
        const account = accountMap[accountId];
        return account ? `${account.code} - ${account.name}` : 'Unknown account';
    };

    const isAccountLegacy = (accountId: string) => {
        const account = accountMap[accountId];
        return !account || !account.isActive || !account.isPostable;
    };

    const postingPreview = useMemo<PostingPreviewLine[]>(() => {
        const debitAccountId = formData.settlementType === 'Apply to Bill' ? formData.apAccountId : formData.settlementAccountId;
        const lines: PostingPreviewLine[] = [{ side: 'DR', accountId: debitAccountId, amount: totals.total }];

        lines.push({ side: 'CR', accountId: formData.returnAccountId, amount: totals.subtotal });
        if (formData.applyTax && totals.taxAmount > 0) {
            lines.push({ side: 'CR', accountId: formData.taxAccountId, amount: totals.taxAmount });
        }

        return lines;
    }, [formData.settlementType, formData.apAccountId, formData.settlementAccountId, formData.returnAccountId, formData.taxAccountId, formData.applyTax, totals.subtotal, totals.taxAmount, totals.total]);

    const fcBase = 'w-full h-10 px-3 rounded-md border border-neutral-300 bg-neutral-0 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 focus:shadow-[0_0_0_3px_var(--color-primary-100)] disabled:bg-neutral-100 disabled:text-neutral-500 disabled:cursor-not-allowed';

    const renderAccountField = (label: string, key: AccountFieldKey, options: Account[], disabled = false) => {
        if (key !== 'settlementAccountId' && isAccountLegacy(formData[key])) {
            return (
                <div>
                    <label className="form-label">{label}</label>
                    <div className="journal-account-legacy">
                        <span>{formatAccountOption(formData[key])}</span>
                        <span className="coa-state-badge coa-state-archived">Legacy / Inactive</span>
                    </div>
                </div>
            );
        }

        return (
            <div>
                <label className="form-label">{label}</label>
                <select
                    aria-label={label}
                    className={fcBase}
                    value={formData[key]}
                    onChange={(event) => setFormData((prev) => ({ ...prev, [key]: event.target.value }))}
                    disabled={isView || disabled}
                >
                    {key === 'settlementAccountId' && formData[key] && !options.some(account => account.id === formData[key]) && (
                        <option value={formData[key]} disabled>{formatAccountOption(formData[key])} — {translate(language, 'Unavailable for refunds')}</option>
                    )}
                    {options.map((account) => (
                        <option key={account.id} value={account.id}>{account.code} - {account.name}</option>
                    ))}
                </select>
            </div>
        );
    };

    const closeTab = useWorkspaceStore((s) => s.closeTab);
    const clearDraft = useWorkspaceStore((s) => s.clearDraft);

    /**
     * Finalize a save. In workspace mode the tab owns navigation — drop the
     * seeded draft and close the tab, which lands the user back on the module's
     * catalog. In route mode keep the legacy list redirect.
     */
    const finishSave = () => {
        if (workspaceTabId) {
            clearDraft(workspaceTabId);
            closeTab(workspaceTabId);
            return;
        }
        navigate('/ap/debits');
    };

    const handleSaveDebit = async (saveAsDraft = false) => {
        if (!formData.linkedReturnId || formData.lines.length === 0) {
            window.alert('Create debit note from a purchase return draft or open an existing debit note.');
            return;
        }

        if (formData.settlementType === 'Apply to Bill' && !formData.settlementRef) {
            window.alert('Select the bill to apply this debit note.');
            return;
        }

        if (Number(totals.total || formData.amount || 0) <= 0) {
            window.alert('Debit amount must be greater than zero.');
            return;
        }

        const invalidPostingAccounts = postingPreview
            .filter((line) => Number(line.amount || 0) > 0 && isAccountLegacy(line.accountId))
            .map((line) => formatAccountOption(line.accountId));
        if (invalidPostingAccounts.length > 0) {
            window.alert(`Cannot save debit note. Posting account is inactive/legacy:\n- ${invalidPostingAccounts.join('\n- ')}`);
            return;
        }

        const notePayload: DebitNoteInput = {
            date: formData.debitDate,
            returnId: formData.linkedReturnId,
            vendorId: formData.vendorId,
            vendorName: formData.vendorName,
            sourceBillId: formData.sourceBillId,
            settlementType: formData.settlementType,
            settlementRef: formData.settlementRef,
            settlementAccountId: formData.settlementAccountId,
            apAccountId: formData.apAccountId,
            returnAccountId: formData.returnAccountId,
            taxAccountId: formData.taxAccountId,
            status: saveAsDraft ? 'Draft' : 'Applied',
        };

        try {
            if (mode === 'edit' && formData.debitId) {
                await updateDebitNoteMutation.mutateAsync({ id: formData.debitId, ...notePayload });
            } else {
                // POST always creates a DRAFT (the API ignores client status);
                // applying is a separate DRAFT -> APPLIED transition that
                // triggers the GL posting.
                const created = await createDebitNote.mutateAsync({
                    ...notePayload,
                    amount: roundMoneyDecimal(formData.amount).toFixed(2),
                    taxAmount: roundMoneyDecimal(formData.applyTax ? formData.recordedTaxAmount : 0).toFixed(2),
                    applyTax: formData.applyTax,
                }) as { id?: string };
                if (!saveAsDraft && created?.id) {
                    await updateDebitNoteMutation.mutateAsync({ id: created.id, status: 'Applied' });
                }
            }
        } catch (err) {
            window.alert(`Failed to save debit note: ${err instanceof Error ? err.message : 'Unknown error'}`);
            return;
        }
        finishSave();
    };

    const isPageLoading =
        bankAccountsLoading ||
        billsLoading ||
        chartOfAccountsLoading ||
        debitNotesLoading ||
        purchaseReturnsLoading;

    return (
        <FormPage
            containerClassName="ap-module"
            title="Debit Note"
            backTo="/ap/debits"
            isLoading={isPageLoading}
            actions={
                <>
                    <Button text="Print" variant="secondary" disabled={formData.lines.length === 0} onClick={() => setIsPrintOpen(true)} />
                    {!isView && <Button text="Save Draft" variant="secondary" onClick={() => { void handleSaveDebit(true); }} />}
                    <Button text={isView ? 'Close' : 'Save & Apply'} variant="primary" onClick={isView ? () => navigate('/ap/debits') : () => { void handleSaveDebit(false); }} />
                </>
            }
        >
            <div className="module-status-strip">
                <div className="module-status-meta">
                    <div className="module-status-number">{formData.debitNumber || 'Auto-numbered'}</div>
                    <StatusTag status={isView ? 'Completed' : 'Draft'} label={isView ? 'Posted' : 'Draft'} />
                </div>
                <div className="module-status-total">{formatIDR(totals.total || formData.amount)}</div>
            </div>

            {!isView && <ClosedPeriodBanner date={formData.debitDate} className="mb-4" />}

            <div className="invoice-panel no-top-margin">
                <div className="grid-12 form-grid-tight">
                    <div className="col-span-3">
                        <label className="form-label">Debit #</label>
                        <div className="numbering-row">
                            <select className="h-10 px-2 rounded-md border border-neutral-300 bg-neutral-0 text-sm focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100 disabled:cursor-not-allowed w-[90px] shrink-0" value={numberingMode} onChange={(event) => setNumberingMode(event.target.value)} disabled={isView}>
                                <option value="auto">Auto</option>
                                <option value="manual">Manual</option>
                            </select>
                            <Input className="mb-0" value={formData.debitNumber} onChange={(event) => setFormData((prev) => ({ ...prev, debitNumber: event.target.value }))} disabled={isView || numberingMode === 'auto'} placeholder={debitNoPreview} />
                        </div>
                        {numberingMode === 'auto' ? <div className="numbering-preview">Number is assigned when saved</div> : null}
                    </div>
                    <div className="col-span-2">
                        <label className="form-label">Debit Date</label>
                        <Input className="mb-0" type="date" value={formData.debitDate} onChange={(event) => setFormData((prev) => ({ ...prev, debitDate: event.target.value }))} disabled={isView} />
                    </div>
                    <div className="col-span-3">
                        <label className="form-label">Linked Purchase Return</label>
                        <Input className="mb-0" value={formData.linkedReturnNumber || formData.linkedReturnId} disabled />
                    </div>
                    <div className="col-span-2">
                        <label className="form-label">Vendor</label>
                        <Input className="mb-0" value={formData.vendorName} disabled />
                    </div>
                    <div className="col-span-2">
                        <label className="form-label">Source Bill</label>
                        <Input className="mb-0" value={formData.sourceBillId} disabled />
                    </div>
                </div>
            </div>

            <div className="invoice-panel panel-no-padding mt-12">
                <div className="panel-section-title">Return Lines</div>
                <table className="module-table">
                    <thead>
                        <tr>
                            <th>Description</th>
                            <th className="text-right">Qty Return</th>
                            <th>Unit</th>
                            <th className="text-right">Price</th>
                            <th className="text-right">Line Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {formData.lines.length === 0 ? (
                            <tr><td colSpan={5} className="module-empty-state">No linked return lines.</td></tr>
                        ) : formData.lines.map((line, index) => (
                            <tr key={`${line.lineKey || index}`} className="row-border">
                                <td>{line.description}</td>
                                <td className="text-right">{line.qtyReturn}</td>
                                <td>{line.unit}</td>
                                <td className="text-right">{formatIDR(line.price)}</td>
                                <td className="text-right text-strong">{formatIDR(line.lineTotal ??
                                    roundMoneyDecimal(new MoneyDecimal(line.qtyReturn).mul(line.price)).toFixed(2))}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div className="invoice-panel mt-12">
                <div className="grid-12 form-grid-start">
                    <div className="col-span-8">
                        <label className="form-label">Settlement</label>
                        <div className="panel-box">
                            <div className="settlement-mode-row">
                                <label className="radio-inline">
                                    <input type="radio" name="settlementType" value="Apply to Bill" checked={formData.settlementType === 'Apply to Bill'} onChange={(event) => setFormData((prev) => ({ ...prev, settlementType: event.target.value, settlementRef: '' }))} disabled={isView} />
                                    Apply to open bill
                                </label>
                                <label className="radio-inline">
                                    <input type="radio" name="settlementType" value="Refund from Vendor" checked={formData.settlementType === 'Refund from Vendor'} onChange={(event) => setFormData((prev) => ({ ...prev, settlementType: event.target.value, settlementRef: '' }))} disabled={isView} />
                                    Refund from vendor
                                </label>
                            </div>

                            {formData.settlementType === 'Apply to Bill' ? (
                                <div className="grid-12 form-grid-start">
                                    <div className="col-span-6">
                                        <label className="form-label">Apply To Bill</label>
                                        <select className={fcBase} value={formData.settlementRef} onChange={(event) => setFormData((prev) => ({ ...prev, settlementRef: event.target.value }))} disabled={isView}>
                                            <option value="">Select bill...</option>
                                            {openBillsForVendor.map((option) => (
                                                <option key={option.value} value={option.value}>{option.label}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            ) : (
                                <div className="grid-12 form-grid-start">
                                    <div className="col-span-6">
                                        <label className="form-label">Refund Bank / Cash</label>
                                        <select className={fcBase} value={formData.refundBankId} onChange={(event) => setFormData((prev) => ({ ...prev, refundBankId: event.target.value }))} disabled={isView}>
                                            {bankAccounts.map((account) => (
                                                <option key={account.id} value={account.id}>{account.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="col-span-3">
                                        <label className="form-label">Refund Method</label>
                                        <select className={fcBase} value={formData.refundMethod} onChange={(event) => setFormData((prev) => ({ ...prev, refundMethod: event.target.value }))} disabled={isView}>
                                            <option>Bank Transfer</option>
                                            <option>Cash</option>
                                            <option>Check</option>
                                        </select>
                                    </div>
                                    <div className="col-span-3">
                                        <label className="form-label">Reference</label>
                                        <Input className="mb-0" value={formData.settlementRef} onChange={(event) => setFormData((prev) => ({ ...prev, settlementRef: event.target.value }))} placeholder="Refund reference" disabled={isView} />
                                    </div>
                                </div>
                            )}

                            <div className="grid-12 form-grid-start mt-12">
                                <div className="col-span-4">{renderAccountField('A/P Account (DR)', 'apAccountId', apAccountOptions, formData.settlementType !== 'Apply to Bill')}</div>
                                <div className="col-span-4">{renderAccountField('Return Account (CR)', 'returnAccountId', returnAccountOptions)}</div>
                                <div className="col-span-4">{renderAccountField('Tax Account (CR)', 'taxAccountId', taxAccountOptions, !formData.applyTax)}</div>
                                {formData.settlementType === 'Refund from Vendor' ? (
                                    <div className="col-span-4">{renderAccountField('Refund Account (DR)', 'settlementAccountId', settlementAccountOptions)}</div>
                                ) : null}
                            </div>
                        </div>
                    </div>

                    <div className="col-span-4">
                        <label className="form-label">Summary</label>
                        <div className="panel-box panel-box-tight">
                            <div className="panel-summary-row"><span>Subtotal</span><strong>{formatIDR(totals.subtotal)}</strong></div>
                            <div className="panel-summary-row"><span>Tax ({formData.applyTax ? `${formData.taxRate}%` : '0%'})</span><strong>{formatIDR(formData.applyTax ? totals.taxAmount : 0)}</strong></div>
                            <div className="panel-summary-total"><span className="label">Debit Amount</span><span className="value">{formatIDR(totals.total || formData.amount)}</span></div>
                        </div>
                    </div>

                    <div className="col-span-12">
                        <label className="form-label">Internal Note</label>
                        <textarea className="w-full px-3 py-2 rounded-md border border-neutral-300 bg-neutral-0 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 focus:shadow-[0_0_0_3px_var(--color-primary-100)] disabled:bg-neutral-100 disabled:text-neutral-500 disabled:cursor-not-allowed resize-y" rows={3} value={formData.note} onChange={(event) => setFormData((prev) => ({ ...prev, note: event.target.value }))} disabled={isView} />
                    </div>

                    <div className="col-span-12">
                        <label className="form-label">Posting Preview</label>
                        <div className="panel-box">
                            <table className="bill-posting-table">
                                <thead>
                                    <tr>
                                        <th>Side</th>
                                        <th>Account</th>
                                        <th className="text-right">Amount</th>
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

            <PrintPreviewModal
                isOpen={isPrintOpen}
                onClose={() => setIsPrintOpen(false)}
                title="Debit Note Print Preview"
                documentTitle={`DebitNote_${formData.debitNumber || ''}`}
                defaultPaperSize={printSettings.defaultPaperSize}
            >
                <NotePrintTemplate
                    title="DEBIT NOTE"
                    partyLabel="Vendor"
                    partyName={formData.vendorName}
                    document={{
                        number: formData.debitNumber,
                        date: formData.debitDate,
                        status: isView ? 'Posted' : 'Draft',
                        reference: formData.sourceBillId,
                        notes: formData.note,
                    }}
                    lineItems={formData.lines}
                    subtotal={totals.subtotal}
                    taxAmount={totals.taxAmount}
                    total={totals.total}
                    company={company}
                    options={printSettings}
                />
            </PrintPreviewModal>
        </FormPage>
    );
};

export default DebitNoteForm;
