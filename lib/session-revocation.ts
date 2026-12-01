/**
 * Server-side sign-out (SEC-07). A session token is a signed JWT that stays
 * valid until it expires, so clearing the cookie alone left a copied token
 * usable for up to 8 hours. Signing out now records the token's `jti` here, and
 * every place that accepts a session token refuses a recorded one: the
 * middleware, /auth/me and /auth/refresh.
 *
 * Tokens issued before this change carry no `jti`; they cannot be revoked
 * individually and simply expire (at most 8 hours). A password change or reset
 * still ends every session of the user (credentialStamp, #235).
 */
import { prisma } from './prisma';
import type { TokenPayload } from './auth';

type Db = Pick<typeof prisma, 'revokedSession'>;

/** Has this session been signed out? Tokens without a `jti` cannot be revoked. */
export async function isSessionRevoked(payload: Pick<TokenPayload, 'jti'>, db: Db = prisma): Promise<boolean> {
  if (!payload.jti) return false;
  const row = await db.revokedSession.findUnique({ where: { jti: payload.jti }, select: { jti: true } });
  return row !== null;
}

/** Record a signed-out session until its own expiry, and prune expired rows. */
export async function revokeSession(
  payload: Pick<TokenPayload, 'jti' | 'exp' | 'userId'>,
  db: Db = prisma,
  now = new Date(),
): Promise<void> {
  if (!payload.jti) return;
  const expiresAt = payload.exp ? new Date(payload.exp * 1000) : new Date(now.getTime() + 8 * 60 * 60 * 1000);
  await db.revokedSession.upsert({
    where: { jti: payload.jti },
    create: { jti: payload.jti, userId: payload.userId, expiresAt },
    update: {},
  });
  await db.revokedSession.deleteMany({ where: { expiresAt: { lt: now } } });
}
