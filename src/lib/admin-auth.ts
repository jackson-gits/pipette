import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

export const ADMIN_COOKIE_NAME = 'pipette_admin_token';

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies ADMIN_API_TOKEN via Authorization Bearer header, x-admin-token header,
 * or HttpOnly cookie set by POST /api/admin/auth.
 */
export function isAdminAuthenticated(req: NextRequest): boolean {
  const expected = process.env.ADMIN_API_TOKEN?.trim();
  if (!expected) return true;

  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (bearer && timingSafeMatch(bearer, expected)) return true;

  const headerToken = req.headers.get('x-admin-token')?.trim();
  if (headerToken && timingSafeMatch(headerToken, expected)) return true;

  const cookieToken = req.cookies.get(ADMIN_COOKIE_NAME)?.value?.trim();
  if (cookieToken && timingSafeMatch(cookieToken, expected)) return true;

  return false;
}

export function requireAdminAuth(req: NextRequest): NextResponse | null {
  if (isAdminAuthenticated(req)) return null;
  return NextResponse.json(
    { error: 'Unauthorized: valid ADMIN_API_TOKEN required.' },
    { status: 401 }
  );
}
