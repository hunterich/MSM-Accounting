import { vi } from 'vitest';

/**
 * Financial routes write their audit row with `logAuditTx(tx, ...)` inside the
 * business transaction (issue #237), so a mocked transaction client needs an
 * `auditLog.create`. Adds one when the stub has none and returns the same
 * object, so a test can still assert on `tx.auditLog.create`.
 */
export function withAuditLog<T extends object>(tx: T): T & { auditLog: { create: ReturnType<typeof vi.fn> } } {
  const target = tx as T & { auditLog?: { create: ReturnType<typeof vi.fn> } };
  if (!target.auditLog) target.auditLog = { create: vi.fn(async () => ({})) };
  return target as T & { auditLog: { create: ReturnType<typeof vi.fn> } };
}
