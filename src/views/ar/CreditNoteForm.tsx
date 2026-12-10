import React, { useMemo, useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import Button from '../../components/UI/Button';
import Input from '../../components/UI/Input';
import { translate } from '../../i18n/language';
import { useLanguageStore } from '../../stores/useLanguageStore';
import StatusTag from '../../components/UI/StatusTag';
import { MoneyDecimal, roundMoneyDecimal } from '../../../lib/money-decimal';

interface CreditNoteLine {
    itemId?:  string;
    itemName: string;
    qtyReturn: number;
    unit:     string;
    price:    number;
    lineTotal?: number | string;
}

interface CreditNoteFormData {
    /** DB id of a saved note — the key updates are addressed to. */
    creditId:            string;
    /** Server-assigned document number, for display. */
    creditNumber:        string;
    creditDate:          string;
    /** The sales return's id — this is what the API links the note to. */
    linkedReturnId:      string;
    /** The sales return's human number, for display only. */
    linkedReturnNumber:  string;
    customerId:          string;
    customerName:        string;
    sourceInvoiceId:     string;
    settlementType:      string;
    settlementRef:       string;
    refundBankId:        string;
    refundMethod:        string;
    arAccountId:         string;
    returnAccountId:     string;
    taxAccountId:        string;
    settlementAccountId: string;
    note:                string;
    amount:              number | string;
    recordedTaxAmount:   number | string;
    lines:               CreditNoteLine[];
    applyTax:            boolean;
    taxIncluded:         boolean;
    taxRate:             number;
}

type CreditNoteAccountField = 'arAccountId' | 'returnAccountId' | 'taxAccountId' | 'settlementAccountId';
import { useBankAccounts } from '../../hooks/useBanking';
import { useInvoices } from '../../hooks/useAR';
import { useChartOfAccounts } from '../../hooks/useGL';
import { useCreditNotes, useSalesReturns, useCreateCreditNote, useUpdateCreditNote } from '../../hooks/useReturns';
import { formatDateID, formatIDR } from '../../utils/formatters';
import FormPage from '../../components/Layout/FormPage';
import { useSettingsStore } from '../../stores/useSettingsStore';
import PrintPreviewModal from '../../components/UI/PrintPreviewModal';
import ClosedPeriodBanner from '../../components/UI/ClosedPeriodBanner';
import NotePrintTemplate from '../../components/print/NotePrintTemplate';
import { isAccountUsableForRole, resolveAccountDefaults, resolveBankLinkedAssetAccountId } from '../../../lib/account-defaults';
import { businessToday } from '../../utils/businessDate';
const buildCreditNo = (dateStr: string, seq = 1) => {
    const date = dateStr ? new Date(dateStr) : new Date();
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    return `CRN/${yyyy}/${mm}/${String(seq).padStart(5, '0')}`;
};

function legacyReturnTotals(ret: Partial<CreditNoteFormData>) {
    const subtotal = (ret.lines ?? []).reduce((sum, line) =>
        sum.plus(line.lineTotal ?? roundMoneyDecimal(new MoneyDecimal(line.qtyReturn ?? 0).mul(line.price ?? 0))), new MoneyDecimal(0));
    const rate = new MoneyDecimal(ret.taxRate ?? 0).div(100);
    const taxAmount = ret.applyTax ? roundMoneyDecimal(subtotal.mul(rate).div(ret.taxIncluded ? rate.plus(1) : 1)) : new MoneyDecimal(0);
    return { totalAmount: (ret.taxIncluded ? subtotal : subtotal.plus(taxAmount)).toFixed(2), taxAmount: taxAmount.toFixed(2) };
}

interface CreditNoteFormProps { recordId?: string; mode?: string; workspaceTabId?: string }

const CreditNoteForm = ({ recordId, mode: modeProp, workspaceTabId }: CreditNoteFormProps = {}) => {
    const language = useLanguageStore(state => state.language) ?? 'en';
    const navigate = useNavigate();
    const location = useLocation();
    // In the workspace, identity comes from the owning tab (props), not router
    // state, which is global and races across keep-alive tabs.
    const inWorkspace = workspaceTabId != null;
    const { data: bankAccounts = [], isLoading: bankAccountsLoading } = useBankAccounts();
    const { data: invoicesData, isLoading: invoicesLoading } = useInvoices();
    const invoices = invoicesData?.data ?? [];
    const { data: chartOfAccounts = [], isLoading: chartOfAccountsLoading } = useChartOfAccounts({ withControlFlags: 1 });
    const { data: cnData, isLoading: creditNotesLoading } = useCreditNotes();
    const creditNotes = cnData?.data ?? [];
    const { data: srData, isLoading: salesReturnsLoading } = useSalesReturns();
    const salesReturns = srData?.data ?? [];
    const accountDefaultsConfig = useSettingsStore((s) => s.accountDefaults);
    const company = useSettingsStore((s) => s.companyInfo);
    const printSettings = useSettingsStore((s) => s.printSettings);
    const [isPrintOpen, setIsPrintOpen] = useState(false);
    const createCreditNote = useCreateCreditNote();
    const updateCreditNoteMutation = useUpdateCreditNote();
    // A credit note spawned by a just-saved sales return arrives through the
    // owning tab's draft: router state does not survive the workspace shell, and
    // the prefill is a whole payload that cannot ride in the URL.
    const draftSeed = useWorkspaceStore((s) =>
        (workspaceTabId ? s.tabs.find((t) => t.id === workspaceTabId)?.draft : undefined) as
            | { returnDraft?: any }
            | undefined,
    );
    const state = (inWorkspace
        ? { mode: modeProp ?? 'edit', creditId: recordId, returnDraft: draftSeed?.returnDraft }
        : (location.state || {})) as { mode?: string; returnDraft?: any; creditId?: string };
    const mode = state.mode || 'create'; // create | view | edit
    const isView = mode === 'view';
    const resolvedAccountDefaults = useMemo(
        () => resolveAccountDefaults(chartOfAccounts, accountDefaultsConfig),
        [chartOfAccounts, accountDefaultsConfig]
    );

    const [numberingMode, setNumberingMode] = useState('auto');
    const [formData, setFormData] = useState<CreditNoteFormData>({
        creditId: '',
        creditNumber: '',
        creditDate: businessToday(),
        linkedReturnId: '',
        linkedReturnNumber: '',
        customerId: '',
        customerName: '',
        sourceInvoiceId: '',
        settlementType: 'Apply to Invoice',
        settlementRef: '',
        refundBankId: '',
        refundMethod: 'Bank Transfer',
        arAccountId: '',
        returnAccountId: '',
        taxAccountId: '',
        settlementAccountId: '',
        note: '',
        amount: 0,
        recordedTaxAmount: 0,
        lines: [],
        applyTax: true,
        taxIncluded: false,
        taxRate: 11
    });

    useEffect(() => {
        if (state.returnDraft) {
            const draft = state.returnDraft;
            const customerInvoice = invoices.find((inv) => inv.id === draft.invoiceId);
            const legacyAmounts = draft.totalAmount == null || draft.taxAmount == null ? legacyReturnTotals(draft) : null;
            setNumberingMode('auto');
            setFormData((prev) => ({
                ...prev,
                creditDate: draft.returnDate || prev.creditDate,
                linkedReturnId: draft.id || '',
                linkedReturnNumber: draft.number || '',
                customerId: draft.customerId || customerInvoice?.customerId || '',
                customerName: customerInvoice?.customerName || '',
                sourceInvoiceId: draft.invoiceId,
                arAccountId: draft.arAccountId || prev.arAccountId || resolvedAccountDefaults.arControl,
                returnAccountId: draft.returnAccountId || prev.returnAccountId || resolvedAccountDefaults.arReturn,
                taxAccountId: draft.taxAccountId || prev.taxAccountId || resolvedAccountDefaults.arTax,
                settlementAccountId: prev.settlementAccountId || resolvedAccountDefaults.bankAsset,
                amount: draft.totalAmount ?? legacyAmounts?.totalAmount ?? 0,
                recordedTaxAmount: draft.taxAmount ?? legacyAmounts?.taxAmount ?? 0,
                lines: (draft.lines || []) as CreditNoteLine[],
                applyTax: draft.applyTax,
                taxIncluded: draft.taxIncluded,
                taxRate: draft.taxRate
            }));
            return;
        }

        if (state.creditId) {
            const found = creditNotes.find((cn) => cn.id === state.creditId);
            if (!found) return;
            const linkedReturn = salesReturns.find((ret) => ret.id === found.returnId);
            setNumberingMode('manual');
            setFormData((prev) => ({
                ...prev,
                creditId: found.id,
                creditNumber: found.number,
                creditDate: found.date,
                linkedReturnId: found.returnId,
                linkedReturnNumber: found.returnNumber || linkedReturn?.number || '',
                customerId: found.customerId,
                customerName: found.customerName,
                sourceInvoiceId: found.sourceInvoiceId,
                settlementType: found.settlementType,
                settlementRef: found.settlementRef || '',
                refundBankId: found.refundBankId || prev.refundBankId,
                refundMethod: found.refundMethod || prev.refundMethod,
                arAccountId: found.arAccountId || prev.arAccountId || resolvedAccountDefaults.arControl,
                returnAccountId: found.returnAccountId || prev.returnAccountId || resolvedAccountDefaults.arReturn,
                taxAccountId: found.taxAccountId || prev.taxAccountId || resolvedAccountDefaults.arTax,
                settlementAccountId: found.settlementAccountId || prev.settlementAccountId || resolvedAccountDefaults.bankAsset,
                amount: found.amount,
                recordedTaxAmount: found.taxAmount,
                lines: (linkedReturn?.lines || []) as CreditNoteLine[],
                applyTax: found.applyTax,
                taxIncluded: linkedReturn?.taxIncluded ?? false,
                taxRate: linkedReturn?.taxRate ?? 11
            }));
        }
    }, [state.returnDraft, state.creditId, invoices, creditNotes, salesReturns, resolvedAccountDefaults]);

    useEffect(() => {
        if (state.creditId) return;
        if (formData.settlementType !== 'Refund') return;
        const mappedAccountId = resolveBankLinkedAssetAccountId(bankAccounts, chartOfAccounts, accountDefaultsConfig, formData.refundBankId);
        if (!mappedAccountId) return;
        setFormData((prev) => {
            if (prev.settlementAccountId === mappedAccountId) return prev;
            return { ...prev, settlementAccountId: mappedAccountId };
        });
    }, [state.creditId, formData.refundBankId, formData.settlementType, bankAccounts, chartOfAccounts, accountDefaultsConfig]);

    useEffect(() => {
        if (!formData.refundBankId && bankAccounts[0]?.id) {
            setFormData((prev) => ({ ...prev, refundBankId: prev.refundBankId || bankAccounts[0].id }));
        }
    }, [bankAccounts, formData.refundBankId]);

    useEffect(() => {
        if (state.creditId) return;
        setFormData((prev) => {
            let changed = false;
            const next = { ...prev };
            if (!next.arAccountId && resolvedAccountDefaults.arControl) {
                next.arAccountId = resolvedAccountDefaults.arControl;
                changed = true;
            }
            if (!next.returnAccountId && resolvedAccountDefaults.arReturn) {
                next.returnAccountId = resolvedAccountDefaults.arReturn;
                changed = true;
            }
            if (!next.taxAccountId && resolvedAccountDefaults.arTax) {
                next.taxAccountId = resolvedAccountDefaults.arTax;
                changed = true;
            }
            if (!next.settlementAccountId && resolvedAccountDefaults.bankAsset) {
                next.settlementAccountId = resolvedAccountDefaults.bankAsset;
                changed = true;
            }
            return changed ? next : prev;
        });
    }, [state.creditId, resolvedAccountDefaults]);

    const creditNoPreview = useMemo(() => buildCreditNo(formData.creditDate, creditNotes.length + 1), [formData.creditDate]);

    const accountMap = useMemo<Record<string, any>>(() => {
        return chartOfAccounts.reduce((map: Record<string, any>, account) => {
            map[account.id] = account;
            return map;
        }, {});
    }, [chartOfAccounts]);

    const arAccountOptions = useMemo(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Asset');
    }, [chartOfAccounts]);

    const returnAccountOptions = useMemo(() => {
        // Contra-revenue (preferred) or an existing expense account (#220).
        return chartOfAccounts.filter((account) => isAccountUsableForRole(account, 'arReturn'));
    }, [chartOfAccounts]);

    const taxAccountOptions = useMemo(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Liability');
    }, [chartOfAccounts]);

    const settlementAccountOptions = useMemo(() => {
        return chartOfAccounts.filter((account) => account.isActive && account.isPostable && account.type === 'Asset' &&
            !account.isPartyControlAccount && account.id !== formData.arAccountId);
    }, [chartOfAccounts, formData.arAccountId]);

    const openInvoicesForCustomer = useMemo(() => {
        if (!formData.sourceInvoiceId) return [];
        const source = invoices.find((inv) => inv.id === formData.sourceInvoiceId);
        if (!source) return [];
        return invoices
            .filter((inv) => inv.customerId === source.customerId)
            .filter((inv) => inv.status !== 'Paid')
            .map((inv) => ({ value: inv.id, label: `${inv.number || inv.id} • ${formatDateID(inv.date)} • ${formatIDR(inv.amount)}` }));
    }, [formData.sourceInvoiceId, invoices]);

    const totals = useMemo(() => {
        const total = roundMoneyDecimal(formData.amount);
        const taxAmount = roundMoneyDecimal(formData.applyTax ? formData.recordedTaxAmount : 0);
        return { subtotal: total.minus(taxAmount).toNumber(), taxAmount: taxAmount.toNumber(), total: total.toNumber() };
    }, [formData.amount, formData.recordedTaxAmount, formData.applyTax]);

    const formatAccountOption = (accountId: string) => {
        const account = accountMap[accountId];
        return account ? `${account.code} - ${account.name}` : 'Unknown account';
    };

    const isAccountLegacy = (accountId: string) => {
        const account = accountMap[accountId];
        return !account || !account.isActive || !account.isPostable;
    };

    const postingPreview = useMemo(() => {
        const lines = [
            {
                side: 'DR',
                accountId: formData.returnAccountId,
                amount: totals.subtotal
            }
        ];

        if (formData.applyTax && totals.taxAmount > 0) {
            lines.push({
                side: 'DR',
                accountId: formData.taxAccountId,
                amount: totals.taxAmount
            });
        }

        lines.push({
            side: 'CR',
            accountId: formData.settlementType === 'Apply to Invoice' ? formData.arAccountId : formData.settlementAccountId,
            amount: totals.total
        });

        return lines;
    }, [
        formData.returnAccountId,
        formData.taxAccountId,
        formData.arAccountId,
        formData.settlementAccountId,
        formData.settlementType,
        formData.applyTax,
        totals.subtotal,
        totals.taxAmount,
        totals.total
    ]);
    const isPageLoading =
        bankAccountsLoading ||
        invoicesLoading ||
        chartOfAccountsLoading ||
        creditNotesLoading ||
        salesReturnsLoading;

    const fcBase = 'w-full h-10 px-3 rounded-md border border-neutral-300 bg-neutral-0 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 focus:shadow-[0_0_0_3px_var(--color-primary-100)] disabled:bg-neutral-100 disabled:text-neutral-500 disabled:cursor-not-allowed';

    const renderAccountField = (label: string, key: CreditNoteAccountField, options: any[], disabled = false) => {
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
                        <option key={account.id} value={account.id}>
                            {account.code} - {account.name}
                        </option>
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
        navigate('/ar/credits');
    };

    const handleSaveCredit = async (saveAsDraft = false) => {
        if (!formData.linkedReturnId || formData.lines.length === 0) {
            window.alert('Create credit note from a sales return draft or open an existing credit note.');
            return;
        }

        if (formData.settlementType === 'Apply to Invoice' && !formData.settlementRef) {
            window.alert('Select the invoice to apply this credit note.');
            return;
        }

        if (Number(totals.total || formData.amount || 0) <= 0) {
            window.alert('Credit amount must be greater than zero.');
            return;
        }

        const invalidPostingAccounts = postingPreview
            .filter((line) => Number(line.amount || 0) > 0 && isAccountLegacy(line.accountId))
            .map((line) => formatAccountOption(line.accountId));
        if (invalidPostingAccounts.length > 0) {
            window.alert(
                `Cannot save credit note. Posting account is inactive/legacy:\n- ${invalidPostingAccounts.join('\n- ')}`
            );
            return;
        }

        const creditNumber = numberingMode === 'manual' ? formData.creditNumber : undefined;

        const notePayload = {
            ...(creditNumber && { id: creditNumber }),
            date: formData.creditDate,
            returnId: formData.linkedReturnId,
            customerId: formData.customerId,
            customerName: formData.customerName,
            sourceInvoiceId: formData.sourceInvoiceId,
            settlementType: formData.settlementType,
            settlementRef: formData.settlementRef,
            refundBankId: formData.refundBankId,
            refundMethod: formData.refundMethod,
            arAccountId: formData.arAccountId,
            returnAccountId: formData.returnAccountId,
            taxAccountId: formData.taxAccountId,
            settlementAccountId: formData.settlementAccountId,
            amount: roundMoneyDecimal(formData.amount).toFixed(2),
            taxAmount: roundMoneyDecimal(formData.applyTax ? formData.recordedTaxAmount : 0).toFixed(2),
            applyTax: formData.applyTax,
            status: saveAsDraft ? 'Draft' : 'Applied',
        };

        try {
            if (mode === 'edit' && formData.creditId) {
                await updateCreditNoteMutation.mutateAsync({ id: formData.creditId, ...notePayload } as any);
            } else {
                // POST always creates a DRAFT (the API ignores client status);
                // applying is a separate DRAFT -> APPLIED transition that
                // triggers the GL posting.
                const created = await createCreditNote.mutateAsync(notePayload as any) as { id?: string };
                if (!saveAsDraft && created?.id) {
                    await updateCreditNoteMutation.mutateAsync({ id: created.id, status: 'Applied' } as any);
                }
            }
        } catch (err) {
            window.alert(`Failed to save credit note: ${err instanceof Error ? err.message : 'Unknown error'}`);
            return;
        }
        finishSave();
    };

    return (
        <FormPage
            containerClassName="ar-module"
            title="Credit Note"
            backTo="/ar/credits"
            isLoading={isPageLoading}
            actions={(
                <>
                    <Button text="Print" variant="secondary" disabled={formData.lines.length === 0} onClick={() => setIsPrintOpen(true)} />
                    {!isView && <Button text="Save Draft" variant="secondary" onClick={() => { void handleSaveCredit(true); }} />}
                    <Button text={isView ? 'Close' : 'Save & Apply'} variant="primary" onClick={isView ? () => navigate('/ar/credits') : () => { void handleSaveCredit(false); }} />
                </>
            )}
        >

            <div className="module-status-strip">
                <div className="module-status-meta">
                    <div className="module-status-number">{formData.creditNumber || 'Auto-numbered'}</div>
                    <StatusTag status={isView ? 'Completed' : 'Draft'} label={isView ? 'Posted' : 'Draft'} />
                </div>
                <div className="module-status-total">{formatIDR(totals.total || formData.amount)}</div>
            </div>

            {!isView && <ClosedPeriodBanner date={formData.creditDate} className="mb-4" />}

            <div className="invoice-panel no-top-margin">
                <div className="grid-12 form-grid-tight">
                    <div className="col-span-3">
                        <label className="form-label">Credit #</label>
                        <div className="numbering-row">
                            <select className="h-10 px-2 rounded-md border border-neutral-300 bg-neutral-0 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 disabled:bg-neutral-100 disabled:cursor-not-allowed w-[90px] shrink-0" value={numberingMode} onChange={(e) => setNumberingMode(e.target.value)} disabled={isView}>
                                <option value="auto">Auto</option>
                                <option value="manual">Manual</option>
                            </select>
                            <Input className="mb-0" value={formData.creditNumber} onChange={(e) => setFormData((prev) => ({ ...prev, creditNumber: e.target.value }))} disabled={isView || numberingMode === 'auto'} placeholder={creditNoPreview} />
                        </div>
                        {numberingMode === 'auto' && (
                            <div className="numbering-preview">
                                Number is assigned when saved
                            </div>
                        )}
                    </div>
                    <div className="col-span-2">
                        <label className="form-label">Credit Date</label>
                        <Input className="mb-0" type="date" value={formData.creditDate} onChange={(e) => setFormData((prev) => ({ ...prev, creditDate: e.target.value }))} disabled={isView} />
                    </div>
                    <div className="col-span-3">
                        <label className="form-label">Linked Sales Return</label>
                        <Input className="mb-0" value={formData.linkedReturnNumber || formData.linkedReturnId} disabled />
                    </div>
                    <div className="col-span-2">
                        <label className="form-label">Customer</label>
                        <Input className="mb-0" value={formData.customerName} disabled />
                    </div>
                    <div className="col-span-2">
                        <label className="form-label">Source Invoice</label>
                        <Input className="mb-0" value={invoices.find(inv => inv.id === formData.sourceInvoiceId)?.number || formData.sourceInvoiceId} disabled />
                    </div>
                </div>
            </div>

            <div className="invoice-panel panel-no-padding mt-12">
                <div className="panel-section-title">Return Lines</div>
                <table className="module-table">
                    <thead>
                        <tr>
                            <th>Item</th>
                            <th className="text-right">Qty Return</th>
                            <th>Unit</th>
                            <th className="text-right">Price</th>
                            <th className="text-right">Line Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {formData.lines.length === 0 && (
                            <tr>
                                <td colSpan={5} className="module-empty-state">
                                    No linked return lines.
                                </td>
                            </tr>
                        )}
                        {formData.lines.map((line, idx) => (
                            <tr key={`${line.itemId}-${idx}`} className="row-border">
                                <td>{line.itemName}</td>
                                <td className="text-right">{line.qtyReturn}</td>
                                <td>{line.unit}</td>
                                <td className="text-right">{formatIDR(line.price)}</td>
                                <td className="text-right text-strong">{formatIDR(line.lineTotal == null ? Number(line.qtyReturn || 0) * Number(line.price || 0) : Number(line.lineTotal))}</td>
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
                                    <input type="radio" name="settlementType" value="Apply to Invoice" checked={formData.settlementType === 'Apply to Invoice'} onChange={(e) => setFormData((prev) => ({ ...prev, settlementType: e.target.value, settlementRef: '' }))} disabled={isView} />
                                    Apply to open invoice
                                </label>
                                <label className="radio-inline">
                                    <input type="radio" name="settlementType" value="Refund" checked={formData.settlementType === 'Refund'} onChange={(e) => setFormData((prev) => ({ ...prev, settlementType: e.target.value, settlementRef: '' }))} disabled={isView} />
                                    Refund to customer
                                </label>
                            </div>

                            {formData.settlementType === 'Apply to Invoice' ? (
                                <div className="grid-12 form-grid-start">
                                    <div className="col-span-6">
                                        <label className="form-label">Apply To Invoice</label>
                                        <select className={fcBase} value={formData.settlementRef} onChange={(e) => setFormData((prev) => ({ ...prev, settlementRef: e.target.value }))} disabled={isView}>
                                            <option value="">Select invoice...</option>
                                            {openInvoicesForCustomer.map((opt) => (
                                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            ) : (
                                <div className="grid-12 form-grid-start">
                                    <div className="col-span-6">
                                        <label className="form-label">Refund Bank / Cash</label>
                                        <select className={fcBase} value={formData.refundBankId} onChange={(e) => setFormData((prev) => ({ ...prev, refundBankId: e.target.value }))} disabled={isView}>
                                            {bankAccounts.map((acc) => (
                                                <option key={acc.id} value={acc.id}>{acc.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="col-span-3">
                                        <label className="form-label">Refund Method</label>
                                        <select className={fcBase} value={formData.refundMethod} onChange={(e) => setFormData((prev) => ({ ...prev, refundMethod: e.target.value }))} disabled={isView}>
                                            <option>Bank Transfer</option>
                                            <option>Cash</option>
                                            <option>Check</option>
                                        </select>
                                    </div>
                                    <div className="col-span-3">
                                        <label className="form-label">Reference</label>
                                        <Input className="mb-0" value={formData.settlementRef} onChange={(e) => setFormData((prev) => ({ ...prev, settlementRef: e.target.value }))} placeholder="Refund reference" disabled={isView} />
                                    </div>
                                </div>
                            )}

                            <div className="grid-12 form-grid-start mt-12">
                                <div className="col-span-4">
                                    {renderAccountField('Return Account (DR)', 'returnAccountId', returnAccountOptions)}
                                </div>
                                <div className="col-span-4">
                                    {renderAccountField('Tax Account (DR)', 'taxAccountId', taxAccountOptions, !formData.applyTax)}
                                </div>
                                <div className="col-span-4">
                                    {formData.settlementType === 'Apply to Invoice'
                                        ? renderAccountField('A/R Account (CR)', 'arAccountId', arAccountOptions)
                                        : renderAccountField('Refund Account (CR)', 'settlementAccountId', settlementAccountOptions)}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="col-span-4">
                        <label className="form-label">Summary</label>
                        <div className="panel-box panel-box-tight">
                            <div className="panel-summary-row">
                                <span>Subtotal</span>
                                <strong>{formatIDR(totals.subtotal)}</strong>
                            </div>
                            <div className="panel-summary-row">
                                <span>Tax ({formData.applyTax ? `${formData.taxRate}%` : '0%'})</span>
                                <strong>{formatIDR(formData.applyTax ? totals.taxAmount : 0)}</strong>
                            </div>
                            <div className="panel-summary-total">
                                <span className="label">Credit Amount</span>
                                <span className="value">{formatIDR(totals.total || formData.amount)}</span>
                            </div>
                        </div>
                    </div>

                    <div className="col-span-12">
                        <label className="form-label">Internal Note</label>
                        <textarea className="w-full px-3 py-2 rounded-md border border-neutral-300 bg-neutral-0 text-sm text-neutral-900 focus:border-primary-500 focus:outline-0 focus:shadow-[0_0_0_3px_var(--color-primary-100)] disabled:bg-neutral-100 disabled:text-neutral-500 disabled:cursor-not-allowed resize-y" rows={3} value={formData.note} onChange={(e) => setFormData((prev) => ({ ...prev, note: e.target.value }))} disabled={isView} />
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
                                    {postingPreview.map((line, idx) => (
                                        <tr key={`${line.side}-${line.accountId}-${idx}`}>
                                            <td>{line.side}</td>
                                            <td>
                                                {formatAccountOption(line.accountId)}
                                                {isAccountLegacy(line.accountId) ? (
                                                    <span className="coa-state-badge coa-state-archived posting-legacy-badge">Legacy / Inactive</span>
                                                ) : null}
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
                title="Credit Note Print Preview"
                documentTitle={`CreditNote_${formData.creditNumber || ''}`}
                defaultPaperSize={printSettings.defaultPaperSize}
            >
                <NotePrintTemplate
                    title="CREDIT NOTE"
                    partyLabel="Customer"
                    partyName={formData.customerName}
                    document={{
                        number: formData.creditNumber,
                        date: formData.creditDate,
                        status: isView ? 'Posted' : 'Draft',
                        reference: formData.sourceInvoiceId,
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

export default CreditNoteForm;
