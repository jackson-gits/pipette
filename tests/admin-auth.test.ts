import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { ADMIN_COOKIE_NAME, isAdminAuthenticated, requireAdminAuth } from '@/lib/admin-auth';

describe('Admin API authentication', () => {
  const originalToken = process.env.ADMIN_API_TOKEN;

  beforeEach(() => {
    process.env.ADMIN_API_TOKEN = 'test-secret-admin-token';
  });

  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.ADMIN_API_TOKEN;
    } else {
      process.env.ADMIN_API_TOKEN = originalToken;
    }
  });

  it('rejects unauthenticated or wrong-token requests with 401', () => {
    const unauthReq = new NextRequest('http://localhost:3000/api/leads');
    expect(isAdminAuthenticated(unauthReq)).toBe(false);
    expect(requireAdminAuth(unauthReq)?.status).toBe(401);

    const wrongReq = new NextRequest('http://localhost:3000/api/leads', {
      headers: { authorization: 'Bearer wrong-token' },
    });
    expect(isAdminAuthenticated(wrongReq)).toBe(false);
  });

  it('accepts Bearer header, x-admin-token header, and HttpOnly admin cookie', () => {
    const bearerReq = new NextRequest('http://localhost:3000/api/leads', {
      headers: { authorization: 'Bearer test-secret-admin-token' },
    });
    expect(isAdminAuthenticated(bearerReq)).toBe(true);

    const headerReq = new NextRequest('http://localhost:3000/api/leads', {
      headers: { 'x-admin-token': 'test-secret-admin-token' },
    });
    expect(isAdminAuthenticated(headerReq)).toBe(true);

    const cookieReq = new NextRequest('http://localhost:3000/api/leads', {
      headers: { cookie: `${ADMIN_COOKIE_NAME}=test-secret-admin-token` },
    });
    expect(isAdminAuthenticated(cookieReq)).toBe(true);
    expect(requireAdminAuth(cookieReq)).toBeNull();
  });
});
