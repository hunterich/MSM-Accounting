import { NextRequest, NextResponse } from 'next/server';
import { COOKIE_NAME, verifyToken } from '@/lib/auth';
import { corsPreflightResponse, withCors } from '@/lib/cors';
import { revokeSession } from '@/lib/session-revocation';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return corsPreflightResponse();
}

/**
 * Sign out: end this session on the server as well as clearing the cookie, so a
 * copied token stops working immediately instead of at its expiry (SEC-07).
 * Signing out always succeeds for the browser; a missing, invalid or expired
 * token has nothing left to revoke.
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get(COOKIE_NAME)?.value;
  if (token) {
    try {
      const payload = await verifyToken(token);
      if (payload) await revokeSession(payload);
    } catch (error) {
      console.error('[auth] could not record sign-out', error);
    }
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
  return withCors(response);
}
