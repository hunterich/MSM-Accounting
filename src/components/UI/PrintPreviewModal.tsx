import React, { useRef, useEffect, useId, useState } from 'react';
import { useReactToPrint } from 'react-to-print';
import { X, Printer, Download, FileSpreadsheet, Mail } from 'lucide-react';
import Button from './Button';
import type { PaperSize, PrintOrientation } from '../../utils/downloadPdf';
import EmailDocumentDialog, { type EmailDocumentValues } from './EmailDocumentDialog';
import { useToastStore } from '../../stores/useToastStore';

/** Lets the preview offer "Send by email" with the rendered PDF attached. */
export interface EmailAction {
    /** Prefilled recipient, usually the customer's address. */
    defaultTo: string;
    /** Caution shown in the dialog, e.g. when sending will finalize a draft. */
    warning?: string;
    /** When set the button is disabled and this explains why. */
    disabledReason?: string;
    /** Performs the send; throw to show the error in the dialog. */
    send: (args: EmailDocumentValues & { pdfBase64: string; pdfName: string }) => Promise<void>;
}

interface PrintPreviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    documentTitle?: string;
    /** Initial paper size when no saved preference exists (default 'A4'). */
    defaultPaperSize?: PaperSize;
    orientation?: PrintOrientation;
    thermalReceipt?: boolean;
    outputDisabled?: boolean;
    downloadPdf?: (paperSize: PaperSize) => void | Promise<void>;
    emailAction?: EmailAction;
    children?: React.ReactNode;
}

// On-screen container dimensions per paper size (portrait).
const PAPER_DIMENSIONS: Record<PaperSize, { width: number; height: number }> = {
    A4: { width: 210, height: 297 },
    A5: { width: 148, height: 210 },
};

const PAPER_PREF_KEY = 'msm-print-paper-size';

const readSavedPaperSize = (fallback: PaperSize): PaperSize => {
    try {
        const saved = localStorage.getItem(PAPER_PREF_KEY);
        return saved === 'A4' || saved === 'A5' ? saved : fallback;
    } catch {
        return fallback;
    }
};

/**
 * PrintPreviewModal displays a document in an A4/A5 sized container on screen,
 * and handles the actual printing via react-to-print when confirmed. The chosen
 * paper size drives both the on-screen preview and the printed @page size, and
 * is remembered across sessions.
 */
const PrintPreviewModal = ({
    isOpen, onClose, title = 'Print Preview', documentTitle = 'Document', defaultPaperSize = 'A4',
    orientation = 'portrait', thermalReceipt = false, outputDisabled = false, downloadPdf, emailAction, children,
}: PrintPreviewModalProps): React.ReactElement | null => {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const printRef = useRef<HTMLDivElement>(null);
    const titleId = useId();
    const [paperSize, setPaperSize] = useState<PaperSize>(() => readSavedPaperSize(defaultPaperSize));

    const handlePrint = useReactToPrint({
        contentRef: printRef,
        documentTitle,
        pageStyle: `
            @page { ${thermalReceipt ? 'margin: 4mm;' : `size: ${paperSize} ${orientation}; margin: 0;`} }
            @media print {
                html, body { margin: 0 !important; padding: 0 !important; }
                .print-preview-content { print-color-adjust: exact; }
                .print-preview-content tr { break-inside: avoid; }
                .print-preview-content thead { display: table-header-group; }
                .print-preview-receipt { width: 72mm !important; padding: 0 !important; margin: 0 auto; }
            }`,
        onPrintError: () => setOutputError('Could not open the print dialog. Please try again.'),
    });

    const changePaperSize = (size: PaperSize) => {
        setPaperSize(size);
        try { localStorage.setItem(PAPER_PREF_KEY, size); } catch { /* ignore storage failures */ }
    };

    const [exporting, setExporting] = useState<'pdf' | 'xls' | null>(null);
    const [outputError, setOutputError] = useState<string | null>(null);
    const pdfOptions = { documentTitle, paperSize, orientation, thermalReceipt };

    const download = async (format: 'pdf' | 'xls') => {
        const content = printRef.current;
        if (!content || outputDisabled || exporting) return;
        setOutputError(null);
        setExporting(format);
        try {
            if (format === 'xls') {
                const { downloadPrintXls } = await import('../../utils/downloadPrintXls');
                downloadPrintXls(content, documentTitle);
            } else if (downloadPdf) {
                await downloadPdf(paperSize);
            } else {
                const { downloadElementAsPdf } = await import('../../utils/downloadPdf');
                await downloadElementAsPdf(content, pdfOptions);
            }
        } catch (err) {
            console.error(`${format.toUpperCase()} export failed`, err);
            setOutputError(format === 'pdf'
                ? 'Could not create the PDF. You can also choose Save as PDF from Print.'
                : 'Could not create the Excel file. Please try again.');
        } finally {
            setExporting(null);
        }
    };

    const pushToast = useToastStore((s) => s.pushToast);
    const [emailOpen, setEmailOpen] = useState(false);
    const [emailSending, setEmailSending] = useState(false);
    const [emailError, setEmailError] = useState<string | null>(null);

    const handleSendEmail = async (values: EmailDocumentValues) => {
        if (!printRef.current || !emailAction) return;
        setEmailSending(true);
        setEmailError(null);
        try {
            const content = printRef.current;
            const { elementToPdfBase64 } = await import('../../utils/downloadPdf');
            const pdf = await elementToPdfBase64(content, pdfOptions);
            await emailAction.send({ ...values, pdfBase64: pdf.base64, pdfName: pdf.filename });
            setEmailOpen(false);
            pushToast(`Email sent to ${values.to}`, 'success');
        } catch (err) {
            setEmailError(err instanceof Error ? err.message : 'Could not send the email.');
        } finally {
            setEmailSending(false);
        }
    };

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!isOpen || !dialog) return;
        setPaperSize(readSavedPaperSize(defaultPaperSize));
        setOutputError(null);
        dialog.showModal();
        return () => dialog.close();
    }, [isOpen, defaultPaperSize]);

    if (!isOpen) return null;

    const { width, height } = PAPER_DIMENSIONS[paperSize];
    const paperWidth = thermalReceipt ? 80 : orientation === 'landscape' ? height : width;
    const paperHeight = thermalReceipt ? undefined : `${orientation === 'landscape' ? width : height}mm`;
    const actionsDisabled = outputDisabled || !children || Boolean(exporting) || emailSending;
    const close = () => {
        if (exporting || emailSending) return;
        setEmailOpen(false);
        onClose();
    };

    return (
        <dialog ref={dialogRef} aria-labelledby={titleId}
            onKeyDown={(event) => {
                if (event.key === 'Escape' && emailOpen) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!emailSending) setEmailOpen(false);
                }
            }}
            onCancel={(event) => {
                event.preventDefault();
                if (!emailOpen) close();
            }}
            className="m-auto w-[96vw] max-w-6xl max-h-[94dvh] rounded-xl bg-white p-0 shadow-xl backdrop:bg-neutral-900/50 backdrop:backdrop-blur-sm"
        >
            <div className="flex max-h-[94dvh] flex-col overflow-hidden">
                <header className="flex items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3 sm:px-6">
                    <h2 id={titleId} className="text-lg font-bold text-neutral-800">{title}</h2>
                    <button type="button" aria-label="Close preview" onClick={close} disabled={Boolean(exporting) || emailSending}
                        className="rounded-md p-2 text-neutral-600 hover:bg-neutral-100 disabled:opacity-50">
                        <X size={20} />
                    </button>
                </header>
                <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 px-4 py-3 sm:px-6">
                    {thermalReceipt ? <span className="mr-auto text-sm text-neutral-600">80 mm receipt</span> : (
                        <div className="mr-auto flex items-center overflow-hidden rounded-md border border-neutral-300" role="group" aria-label="Paper size">
                            {(['A4', 'A5'] as PaperSize[]).map((size) => (
                                <button
                                    key={size}
                                    type="button"
                                    aria-pressed={paperSize === size}
                                    disabled={Boolean(exporting) || emailSending}
                                    onClick={() => changePaperSize(size)}
                                    className={`px-3 h-9 text-sm font-medium transition-colors ${paperSize === size ? 'bg-primary-600 text-neutral-0' : 'bg-neutral-0 text-neutral-700 hover:bg-neutral-100'}`}
                                >
                                    {size}
                                </button>
                            ))}
                        </div>
                    )}
                    <Button text={exporting === 'xls' ? 'Preparing XLS…' : 'Download XLS'} variant="secondary"
                        icon={<FileSpreadsheet size={16} />} onClick={() => void download('xls')} disabled={actionsDisabled} />
                    <Button
                        text={exporting === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}
                        variant="secondary"
                        icon={<Download size={16} />}
                        onClick={() => void download('pdf')}
                        disabled={actionsDisabled}
                    />
                    {emailAction && (
                        <Button
                            text="Send by email"
                            variant="secondary"
                            icon={<Mail size={16} />}
                            onClick={() => { setEmailError(null); setEmailOpen(true); }}
                            disabled={actionsDisabled || Boolean(emailAction.disabledReason)}
                            title={emailAction.disabledReason}
                        />
                    )}
                    <Button
                        text="Print Document"
                        variant="primary"
                        icon={<Printer size={16} />}
                        onClick={() => { setOutputError(null); handlePrint(); }}
                        disabled={actionsDisabled}
                    />
                </div>
                {outputError && <p role="alert" className="border-b border-neutral-200 px-4 py-2 text-sm text-danger-700 sm:px-6">{outputError}</p>}
                <div className="min-h-0 flex-1 overflow-auto bg-neutral-100 p-3 sm:p-6" tabIndex={0} aria-label="Document preview">
                    <div
                        className="mx-auto bg-white shadow-md ring-1 ring-neutral-200"
                        style={{ width: `${paperWidth}mm`, minHeight: paperHeight }}
                    >
                        <div ref={printRef} className={`print-preview-content w-full${thermalReceipt ? ' print-preview-receipt p-[4mm]' : ''}`}>
                            {children}
                        </div>
                    </div>
                </div>

            </div>

            {emailAction && (
                <EmailDocumentDialog
                    isOpen={emailOpen}
                    onClose={() => setEmailOpen(false)}
                    defaultTo={emailAction.defaultTo}
                    attachmentLabel={`${documentTitle}.pdf`}
                    warning={emailAction.warning}
                    sending={emailSending}
                    error={emailError}
                    onSubmit={handleSendEmail}
                />
            )}

        </dialog>
    );
};

export default PrintPreviewModal;
