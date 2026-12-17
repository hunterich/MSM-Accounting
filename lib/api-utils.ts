import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { withCors } from '@/lib/cors';
import { prisma as defaultPrisma } from '@/lib/prisma';
import { AccessError } from '@/lib/document-access';
import { CreditLimitError } from '@/lib/credit-limit';
import { ApiError } from '@/lib/errors';
import { validateListFilters } from '@/lib/list-filters';
import { redactAuditPayload } from '@/lib/audit-redaction';

// Re-exported so existing `import { ApiError } from '@/lib/api-utils'` keeps working.
export { ApiError };

export function ok(data: unknown, status = 200) {
  return withCors(NextResponse.json(data, { status }));
}

function normalizeAuditPayload(
  payload: unknown,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
  if (payload === undefined) return undefined;
  if (payload === null) return Prisma.JsonNull;

  // Round-trip through JSON to guarantee Prisma receives JSON-safe data.
  return JSON.parse(JSON.stringify(redactAuditPayload(payload))) as Prisma.InputJsonValue;
}

type AuditOpts = {
  orgId: string;
  actorId?: string | null;
  entityType: string;
  entityId: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'VOID' | 'RESET_PASSWORD' | 'CHANGE_PASSWORD';
  payload?: unknown;
};

function buildAuditData(opts: AuditOpts) {
  const payload = normalizeAuditPayload(opts.payload);
  return {
    organizationId: opts.orgId,
    actorId: opts.actorId ?? null,
    entityType: opts.entityType,
    entityId: opts.entityId,
    action: opts.action,
    payload,
  };
}

/**
 * Fire-and-forget audit log writer, for master data only (customers, items,
 * categories, templates...). It runs after the response, outside the business
 * transaction, and a failure is only logged, so the row can go missing.
 *
 * Financial actions (post, void, approve, close, reopen, role and password
 * changes) must use `logAuditTx` inside their transaction instead (issue #237).
 */
export function logAudit(opts: AuditOpts): void {
  Promise.resolve().then(() => defaultPrisma.auditLog.create({ data: buildAuditData(opts) })).catch((e) => {
    console.error('[AuditLog] Failed to write:', e);
  });
}

/**
 * Transactional audit log writer — use inside `prisma.$transaction()`.
 * The audit row is committed atomically with the business operation,
 * guaranteeing the audit trail is never missing for critical mutations.
 */
export function logAuditTx(
  tx: Prisma.TransactionClient,
  opts: AuditOpts,
) {
  return tx.auditLog.create({ data: buildAuditData(opts) });
}

/**
 * "Duplicate record" told the user nothing about which value collided. Prisma
 * names the unique index's columns in `meta.target`; drop the tenant column
 * every index carries and name the rest ("code already exists").
 */
export function duplicateRecordMessage(error: { meta?: Record<string, unknown> | null }): string {
  const target = error.meta?.target;
  const columns = (Array.isArray(target) ? target.map(String) : typeof target === 'string' ? [target] : [])
    .filter((c) => c !== 'organizationId');
  if (columns.length === 0) return 'Duplicate record';
  return `Duplicate record: ${columns.join(' + ')} already exists`;
}

/**
 * Errors whose message is internal detail rather than something written for a
 * user (SEC-07): database client errors can name tables, columns and query
 * shapes, and runtime errors (TypeError, ReferenceError, ...) describe code.
 * Plain `Error`s thrown by our own posting/import logic are deliberate, readable
 * messages (e.g. "Configure the account for … in the shop connection") and are
 * still returned as before.
 */
export function isInternalError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientValidationError ||
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientRustPanicError ||
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError ||
    error instanceof SyntaxError ||
    !(error instanceof Error)
  );
}

/** 500 response: the full error goes to the server log under a short reference. */
export function unexpectedErrorResponse(error: unknown) {
  const reference = Math.random().toString(36).slice(2, 10).toUpperCase();
  console.error(`[api] unhandled error ref=${reference}`, error);
  if (isInternalError(error)) {
    return err(`Something went wrong on the server. If it keeps happening, report reference ${reference}.`, 500);
  }
  return err((error as Error).message, 500);
}

export function err(message: string, status: number) {
  return withCors(NextResponse.json({ error: message }, { status }));
}

export function parsePaginationParams(
  req: NextRequest,
  defaults: { page?: number; limit?: number; maxLimit?: number } = {},
) {
  const url = new URL(req.url);
  validateListFilters(url);
  const { searchParams } = url;
  const defaultPage = defaults.page ?? 1;
  const defaultLimit = defaults.limit ?? 20;
  const maxLimit = defaults.maxLimit ?? 100;

  const rawPage = Number(searchParams.get('page') ?? defaultPage);
  const rawLimit = Number(searchParams.get('limit') ?? defaultLimit);

  const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : defaultPage;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(maxLimit, Math.max(1, Math.trunc(rawLimit)))
    : defaultLimit;

  return { searchParams, page, limit };
}

export type SortDirection = 'asc' | 'desc';

/**
 * Server-side list sorting. `sortBy` must name one of the route's allow-listed
 * columns (anything else is a 400, never a raw Prisma field), `sortDir` is
 * `asc` (default) or `desc`. Without `sortBy` the route's default order is
 * kept. An `id` tie-breaker keeps paging stable when sort values repeat.
 *
 * Sorting has to happen here: the lists are paged on the server, so sorting
 * in the browser only reordered the rows of the current page.
 */
export function parseSortParams<T extends Record<string, unknown>>(
  searchParams: URLSearchParams,
  columns: Record<string, (direction: SortDirection) => T>,
  fallback: T[],
): T[] {
  const sortBy = searchParams.get('sortBy');
  const rawDirection = searchParams.get('sortDir');
  if (rawDirection && rawDirection !== 'asc' && rawDirection !== 'desc') throw new ApiError('Invalid sortDir', 400);
  if (!sortBy) return fallback;
  if (!Object.prototype.hasOwnProperty.call(columns, sortBy)) throw new ApiError('Invalid sortBy', 400);
  const direction: SortDirection = rawDirection === 'desc' ? 'desc' : 'asc';
  return [columns[sortBy](direction), { id: direction } as unknown as T];
}

export function listResponse(
  data: unknown[],
  total: number,
  page: number,
  limit: number
) {
  return ok({ data, total, page, limit });
}

export async function softDelete(
  delegate: {
    updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{ count: number }>;
  },
  where: Record<string, unknown>,
  data: Record<string, unknown>,
) {
  const result = await delegate.updateMany({ where, data });
  return result.count > 0;
}

export async function validateForeignKey(
  delegate: {
    findFirst: (args: { where: Record<string, unknown>; select: { id: true } }) => Promise<{ id: string } | null>;
  },
  where: Record<string, unknown>,
  message: string,
) {
  const record = await delegate.findFirst({
    where,
    select: { id: true },
  });

  if (!record) {
    throw new ApiError(message, 404);
  }

  return record;
}

/**
 * FNV-1a 32-bit hash for advisory lock IDs.
 * Much better distribution than naive char-code sum — reduces lock collisions.
 */
function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  return hash || 1;
}

// Each entry maps to a hardcoded raw SQL query to eliminate any SQL injection risk.
// Numbers are unique per company, so each company has its own sequence per
// prefix. Only numbers in the generated PREFIX-#### form count: a manual number
// such as PO/2026/001 or EMP-ABC never moves the sequence, and the numeric part
// is read as BIGINT (at most 18 digits) so a long manual number cannot overflow.
type NumberQuery = (prisma: any, organizationId: string, pattern: string) => Promise<Array<{ max: bigint | number | null }>>;
const NUMBER_QUERIES: Record<string, NumberQuery> = {
  ARPayment:      (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "ARPayment" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  APPayment:      (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "APPayment" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  Bill:           (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "Bill" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  CreditNote:     (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "CreditNote" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  DebitNote:      (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "DebitNote" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  DeliveryNote:   (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "DeliveryNote" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  Employee:       (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("employeeNo" FROM ${pattern}) AS BIGINT)) AS max FROM "Employee" WHERE "organizationId" = ${org} AND "employeeNo" ~ ${pattern}`,
  PurchaseOrder:  (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "PurchaseOrder" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  PurchaseReturn: (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "PurchaseReturn" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  SalesReturn:    (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "SalesReturn" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  StockAdjustment: (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "StockAdjustment" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  StockCount:     (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "StockCount" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  PayrollRun:     (p, org, pattern) => p.$queryRaw`SELECT MAX(CAST(SUBSTRING("number" FROM ${pattern}) AS BIGINT)) AS max FROM "PayrollRun" WHERE "organizationId" = ${org} AND "number" ~ ${pattern}`,
  // No JournalEntry: journal numbers come only from allocateJournalEntryNumber
  // (lib/journal-posting.ts), which is per-org and never reuses a number.
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Sequential number generator using Postgres advisory lock.
 * Safe for concurrent requests — only one transaction per company and table
 * increments at a time.
 *
 * All SQL is fully hardcoded per table — no string interpolation.
 *
 * @param prisma         - Prisma client instance (or transaction)
 * @param tableName      - Prisma model name — must have a hardcoded query in NUMBER_QUERIES
 * @param field          - Unused (kept for API compat) — the field is baked into each query
 * @param prefix         - Number prefix (e.g. 'BILL', 'PO', 'ARP', 'APP', 'EMP')
 * @param organizationId - The company whose sequence to continue
 */
export async function nextNumber(
  prisma: any,
  tableName: string,
  field: string,
  prefix: string,
  organizationId: string,
): Promise<string> {
  const queryFn = NUMBER_QUERIES[tableName];
  if (!queryFn) {
    throw new Error(`nextNumber: disallowed target "${tableName}"`);
  }
  if (!organizationId) throw new Error('nextNumber: organizationId is required');

  const lockId = fnv1aHash(`next-number:${tableName}:${organizationId}`);
  await prisma.$executeRaw`SELECT pg_advisory_xact_lock(${lockId})`;
  const rows = await queryFn(prisma, organizationId, `^${escapeRegExp(prefix)}-([0-9]{1,18})$`);
  const max = BigInt(rows[0]?.max ?? 0);
  return `${prefix}-${String(max + BigInt(1)).padStart(4, '0')}`;
}

/**
 * Extract and validate orgId from request headers.
 * Throws ApiError(401) if missing.
 */
export function requireOrg(req: NextRequest): string {
  const orgId = req.headers.get('x-org-id');
  if (!orgId) throw new ApiError('Unauthenticated', 401);
  return orgId;
}

/**
 * Extract the caller's user id WITHOUT requiring a tenant context.
 *
 * Only for the org-optional routes (see `isOrgOptionalPath` in lib/auth.ts):
 * a user with no company yet has no `x-org-id` to present, so `requireAuth`
 * would 401 them out of ever creating their first one. Every tenant-scoped
 * route must keep using `requireAuth`/`requireOrg`.
 * Throws ApiError(401) if the header is missing.
 */
export function requireUser(req: NextRequest): string {
  const userId = req.headers.get('x-user-id');
  if (!userId) throw new ApiError('Unauthenticated', 401);
  return userId;
}

/**
 * Extract and validate both orgId and userId from request headers.
 * Throws ApiError(401) if either is missing.
 */
export function requireAuth(req: NextRequest): { orgId: string; userId: string } {
  const orgId = req.headers.get('x-org-id');
  const userId = req.headers.get('x-user-id');
  if (!orgId || !userId) throw new ApiError('Unauthenticated', 401);
  return { orgId, userId };
}

/**
 * Centralized error-handling wrapper for API route handlers.
 * Catches ApiError, AccessError, CreditLimitError, and Prisma errors.
 */
export function withHandler<TContext = unknown>(
  handler: (req: NextRequest, ctx: TContext) => Promise<NextResponse>,
): {
  (req: NextRequest): Promise<NextResponse>;
  (req: NextRequest, ctx: TContext): Promise<NextResponse>;
} {
  return (async (req: NextRequest, ctx?: TContext) => {
    try {
      return await handler(req, ctx as TContext);
    } catch (error) {
      if (
        error instanceof ApiError ||
        error instanceof AccessError ||
        error instanceof CreditLimitError
      ) {
        return err(error.message, error.status);
      }

      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') return err(duplicateRecordMessage(error), 409);
        if (error.code === 'P2025') return err('Record not found', 404);
      }

      // A schema's `.parse()` that threw: the caller's input was wrong, not
      // the server. Name the field the way the safeParse routes do.
      if (error instanceof ZodError) {
        const issue = error.issues[0];
        const field = issue?.path?.length ? `${issue.path.join('.')}: ` : '';
        return err(`${field}${issue?.message ?? 'Invalid input'}`, 400);
      }

      return unexpectedErrorResponse(error);
    }
  }) as {
    (req: NextRequest): Promise<NextResponse>;
    (req: NextRequest, ctx: TContext): Promise<NextResponse>;
  };
}
