import { describe, it, expect } from 'vitest';
import { pdfPageRanges, pdfBase64FromDataUri } from '../downloadPdf';
import { printFilename } from '../printFilename';

describe('pdfPageRanges', () => {
  it('preserves a full page and splits longer content without overlap', () => {
    expect(pdfPageRanges(297, 297)).toEqual([{ start: 0, end: 297 }]);
    expect(pdfPageRanges(600, 297)).toEqual([{ start: 0, end: 297 }, { start: 297, end: 594 }, { start: 594, end: 600 }]);
  });
  it('moves an item to the next page when the original cut bisects its row', () => {
    expect(pdfPageRanges(400, 297, [{ start: 280, end: 305 }])).toEqual([{ start: 0, end: 280 }, { start: 280, end: 400 }]);
  });
  it('advances even when one row exceeds a page', () => {
    expect(pdfPageRanges(400, 297, [{ start: 0, end: 400 }])).toEqual([{ start: 0, end: 297 }, { start: 297, end: 400 }]);
  });
});

describe('printFilename', () => {
  it('appends .pdf to a clean title', () => {
    expect(printFilename('Invoice_INV-2026-00001', 'pdf')).toBe('Invoice_INV-2026-00001.pdf');
  });
  it('replaces filesystem-unsafe characters', () => {
    expect(printFilename('a/b:c?', 'pdf')).toBe('a_b_c_.pdf');
  });
  it('collapses whitespace to underscores', () => {
    expect(printFilename('  hello world ', 'pdf')).toBe('hello_world.pdf');
  });
  it('falls back to "document" when empty or missing', () => {
    expect(printFilename('', 'pdf')).toBe('document.pdf');
    expect(printFilename(undefined, 'pdf')).toBe('document.pdf');
  });
  it('does not double the .pdf extension', () => {
    expect(printFilename('Invoice.pdf', 'pdf')).toBe('Invoice.pdf');
    expect(printFilename('Report.PDF', 'xls')).toBe('Report.xls');
  });
  it('collapses consecutive underscores', () => {
    expect(printFilename('a//b', 'pdf')).toBe('a_b.pdf');
  });
  it('returns document.pdf for a bare .pdf title', () => {
    expect(printFilename('.pdf', 'pdf')).toBe('document.pdf');
  });
});

describe('pdfBase64FromDataUri', () => {
  it('extracts the payload from a jsPDF data URI', () => {
    expect(pdfBase64FromDataUri('data:application/pdf;filename=generated.pdf;base64,JVBERi0=')).toBe('JVBERi0=');
  });
  it('returns an empty string when there is no base64 marker', () => {
    expect(pdfBase64FromDataUri('data:text/plain,hello')).toBe('');
  });
});
