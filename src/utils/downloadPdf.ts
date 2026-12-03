import { toCanvas } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { printFilename } from './printFilename';

export type PaperSize = 'A4' | 'A5';
export type PrintOrientation = 'portrait' | 'landscape';

interface PrintPdfOptions {
    documentTitle?: string;
    paperSize?: PaperSize;
    orientation?: PrintOrientation;
    thermalReceipt?: boolean;
}

/** Split the rendered image into pages, moving a cut above any row it bisects. */
export function pdfPageRanges(height: number, pageHeight: number, rows: readonly { start: number; end: number }[] = []) {
    const pages: { start: number; end: number }[] = [];
    if (!(pageHeight > 0)) return pages;
    for (let start = 0; start < height;) {
        const limit = Math.min(start + pageHeight, height);
        const splitRow = rows.find((row) => row.start > start && row.start < limit && row.end > limit);
        const end = splitRow?.start ?? limit;
        pages.push({ start, end });
        start = end;
    }
    return pages;
}

/** Pull the raw base64 payload out of a jsPDF `datauristring` output. */
export function pdfBase64FromDataUri(dataUri: string): string {
    const marker = 'base64,';
    const at = dataUri.indexOf(marker);
    return at === -1 ? '' : dataUri.slice(at + marker.length);
}

async function renderElementToPdf(el: HTMLElement, opts: PrintPdfOptions): Promise<jsPDF> {
    const canvas = await toCanvas(el, {
        pixelRatio: 2, backgroundColor: '#ffffff', cacheBust: true,
        filter: (node) => !(node instanceof Element) || !node.classList.contains('print:hidden'),
    });
    if (!canvas.width || !canvas.height) throw new Error('The print preview is empty.');
    const receiptHeight = Math.min(5000, Math.max(20, canvas.height * 80 / canvas.width));
    const format = opts.thermalReceipt ? [80, receiptHeight] : opts.paperSize === 'A5' ? 'a5' : 'a4';
    const orientation = opts.thermalReceipt ? (receiptHeight < 80 ? 'landscape' : 'portrait') : opts.orientation ?? 'portrait';
    const pdf = new jsPDF({ unit: 'mm', format, orientation, compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const mmPerPixel = pageW / canvas.width;
    const pagePixels = Math.round(pageH / mmPerPixel);
    const bounds = el.getBoundingClientRect();
    const scale = canvas.height / bounds.height;
    const rowBounds = Array.from(el.querySelectorAll('tr, [data-print-row]'), (row) => {
        const rect = row.getBoundingClientRect();
        return { start: Math.round((rect.top - bounds.top) * scale), end: Math.round((rect.bottom - bounds.top) * scale) };
    });
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    const context = slice.getContext('2d');
    if (!context) throw new Error('Could not render the PDF pages.');
    for (const { start, end } of pdfPageRanges(canvas.height, pagePixels, rowBounds)) {
        slice.height = end - start;
        context.drawImage(canvas, 0, start, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
        if (start > 0) pdf.addPage();
        pdf.addImage(slice.toDataURL('image/png'), 'PNG', 0, 0, pageW, Math.min(pageH, slice.height * mmPerPixel), undefined, 'FAST');
    }
    return pdf;
}

/**
 * Rasterize a DOM element and save it as an A4/A5 PDF (image-based, multi-page).
 * Renders via the browser (html-to-image), so it matches the on-screen preview
 * and tolerates modern CSS (Tailwind v4 oklch) that html2canvas cannot parse.
 */
export async function downloadElementAsPdf(
    el: HTMLElement,
    opts: PrintPdfOptions,
): Promise<void> {
    const pdf = await renderElementToPdf(el, opts);
    pdf.save(printFilename(opts.documentTitle, 'pdf'));
}

/**
 * Same rendering as {@link downloadElementAsPdf}, but returns the PDF as a
 * base64 string and its filename, e.g. to attach it to an email.
 */
export async function elementToPdfBase64(
    el: HTMLElement,
    opts: PrintPdfOptions,
): Promise<{ base64: string; filename: string }> {
    const pdf = await renderElementToPdf(el, opts);
    return {
        base64: pdfBase64FromDataUri(pdf.output('datauristring')),
        filename: printFilename(opts.documentTitle, 'pdf'),
    };
}
