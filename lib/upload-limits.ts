/**
 * Upload size limits (SEC-07). Route handlers have no request body limit of
 * their own (the `bodySizeLimit` in next.config.mjs applies to Server Actions
 * only), so a very large upload would be read fully into memory. Each upload
 * route checks the declared Content-Length, bounds the stream during parsing,
 * then checks the file's actual size.
 */
export const MAX_BANK_STATEMENT_BYTES = 5 * 1024 * 1024;
export const MAX_BILL_IMPORT_BYTES = 10 * 1024 * 1024;

/** Multipart framing (boundaries, headers, other small fields) on top of the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** A refusal message when the request body is declared larger than allowed, else null. */
export function declaredBodyTooLarge(headers: { get(name: string): string | null }, maxFileBytes: number): string | null {
  const declared = Number(headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxFileBytes + FORM_OVERHEAD_BYTES) {
    return `The file is too large. The limit is ${megabytes(maxFileBytes)}.`;
  }
  return null;
}

/** A refusal message when the uploaded file is larger than allowed, else null. */
export function fileTooLarge(file: { size: number }, maxFileBytes: number): string | null {
  return file.size > maxFileBytes ? `The file is too large. The limit is ${megabytes(maxFileBytes)}.` : null;
}

export class UploadBodyTooLarge extends Error {}

/** Bound bytes read even when Content-Length is absent or dishonest. */
export async function readLimitedMultipart(request: Request, maxFileBytes: number): Promise<FormData> {
  if (!request.body) throw new Error('Missing request body');
  let received = 0;
  const limit = maxFileBytes + FORM_OVERHEAD_BYTES;
  const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > limit) {
        controller.error(new UploadBodyTooLarge(`The file is too large. The limit is ${megabytes(maxFileBytes)}.`));
        return;
      }
      controller.enqueue(chunk);
    },
  }));
  return new Response(bounded, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
}
