import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { MAX_BANK_STATEMENT_BYTES } from '@/lib/upload-limits';

vi.mock('@/lib/prisma', () => ({ prisma: { bankAccount: { findFirst: vi.fn() } } }));
vi.mock('@/lib/cors', () => ({ withCors: (response: Response) => response, corsPreflightResponse: () => new Response(null, { status: 204 }), CORS_HEADERS: {} }));

import { prisma } from '@/lib/prisma';
import { POST } from '../bank-statements/route';

describe('bank statement upload limit', () => {
  it('rejects an oversized body with no Content-Length before looking up the account', async () => {
    const form = new FormData();
    form.append('file', new File([new Uint8Array(MAX_BANK_STATEMENT_BYTES + 70_000)], 'statement.csv', { type: 'text/csv' }));
    form.append('bankAccountId', 'bank-1');
    const request = new NextRequest('http://localhost/api/v1/bank-statements', {
      method: 'POST', headers: { 'x-org-id': 'org-a', 'x-user-id': 'user-1', 'x-role-type': 'ADMIN' }, body: form,
    });
    expect(request.headers.has('content-length')).toBe(false);
    expect((await POST(request)).status).toBe(413);
    expect(prisma.bankAccount.findFirst).not.toHaveBeenCalled();
  });
});
