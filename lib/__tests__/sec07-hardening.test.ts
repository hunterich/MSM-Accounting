/**
 * SEC-07 hardening (docs/AUDIT-2026-11-26.md): which 500 messages reach the
 * browser, upload size limits and HTML escaping in emails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { ApiError, withHandler } from '../api-utils';
import { declaredBodyTooLarge, fileTooLarge, MAX_BANK_STATEMENT_BYTES, MAX_BILL_IMPORT_BYTES } from '../upload-limits';
import { renderHtmlTemplate } from '../email';

const req = () => new NextRequest('http://localhost/api/v1/test');
const failWith = (error: unknown) => withHandler(async () => { throw error; })(req());

describe('500 responses do not leak internals', () => {
  afterEach(() => vi.restoreAllMocks());

  it('hides database client errors behind a reference and logs the detail', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await failWith(new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed on the field: `JournalLine_accountId_fkey (index)`',
      { code: 'P2003', clientVersion: '6.2.1' },
    ));
    expect(res.status).toBe(500);
    const { error } = await res.json();
    expect(error).toMatch(/^Something went wrong on the server\. If it keeps happening, report reference [A-Z0-9]{4,}\.$/);
    expect(error).not.toMatch(/JournalLine|constraint/);
    const reference = error.match(/reference ([A-Z0-9]+)/)[1];
    expect(String(log.mock.calls[0][0])).toContain(reference);
  });

  it('hides programming errors such as TypeError', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await failWith(new TypeError("Cannot read properties of undefined (reading 'organizationId')"));
    expect((await res.json()).error).not.toMatch(/organizationId/);
  });

  it('keeps deliberate messages from our own posting and import code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await failWith(new Error('Configure the account for shippingFee in the shop connection before importing this settlement.'));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('Configure the account for shippingFee in the shop connection before importing this settlement.');
  });

  it('leaves expected errors (ApiError) unchanged', async () => {
    const res = await failWith(new ApiError('Accounting period is closed', 422));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('Accounting period is closed');
  });

  it('still answers normally when nothing throws', async () => {
    const res = await withHandler(async () => NextResponse.json({ ok: true }))(req());
    expect(res.status).toBe(200);
  });
});

describe('upload size limits', () => {
  const headers = (length: number | null) => ({ get: (name: string) => (name === 'content-length' && length !== null ? String(length) : null) });

  it('refuses a declared body far above the limit before parsing', () => {
    expect(declaredBodyTooLarge(headers(50 * 1024 * 1024), MAX_BANK_STATEMENT_BYTES)).toBe('The file is too large. The limit is 5 MB.');
    expect(declaredBodyTooLarge(headers(MAX_BILL_IMPORT_BYTES + 10 * 1024), MAX_BILL_IMPORT_BYTES)).toBeNull(); // within form overhead
    expect(declaredBodyTooLarge(headers(null), MAX_BANK_STATEMENT_BYTES)).toBeNull(); // chunked: the file check still applies
  });

  it('refuses a file above the limit and accepts one at the limit', () => {
    expect(fileTooLarge({ size: MAX_BILL_IMPORT_BYTES + 1 }, MAX_BILL_IMPORT_BYTES)).toBe('The file is too large. The limit is 10 MB.');
    expect(fileTooLarge({ size: MAX_BILL_IMPORT_BYTES }, MAX_BILL_IMPORT_BYTES)).toBeNull();
  });
});

describe('email templates escape record values', () => {
  it('inserts names as text, never as markup', () => {
    const html = renderHtmlTemplate('<p>Dear {{customerName}}, total {{amount}}</p>', {
      customerName: '<a href="https://evil.example">Pay here</a> & Co',
      amount: 'Rp 1.000',
    });
    expect(html).toBe('<p>Dear &lt;a href=&quot;https://evil.example&quot;&gt;Pay here&lt;/a&gt; &amp; Co, total Rp 1.000</p>');
  });

  it('leaves unknown placeholders and the template markup itself alone', () => {
    expect(renderHtmlTemplate('<b>{{missing}}</b>', {})).toBe('<b>{{missing}}</b>');
  });
});
