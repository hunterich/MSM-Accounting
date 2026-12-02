import { describe, expect, it } from 'vitest';
import { readLimitedMultipart, UploadBodyTooLarge } from '../upload-limits';

describe('bounded multipart reading', () => {
  it('parses a valid multipart request without a declared length', async () => {
    const form = new FormData();
    form.append('file', new File(['abc'], 'statement.csv', { type: 'text/csv' }));
    form.append('bankAccountId', 'bank-1');
    const request = new Request('http://localhost/upload', { method: 'POST', body: form });
    expect(request.headers.has('content-length')).toBe(false);
    const result = await readLimitedMultipart(request, 1024);
    expect(result.get('bankAccountId')).toBe('bank-1');
    expect(await (result.get('file') as File).text()).toBe('abc');
  });

  it('rejects an undeclared oversized stream before reading all chunks', async () => {
    let produced = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced++;
        if (produced > 100) controller.close();
        else controller.enqueue(new Uint8Array(4096));
      },
    });
    const request = { body, headers: new Headers({ 'content-type': 'multipart/form-data; boundary=test' }) } as Request;
    await expect(readLimitedMultipart(request, 1024)).rejects.toBeInstanceOf(UploadBodyTooLarge);
    expect(produced).toBeLessThan(100);
  });
});
