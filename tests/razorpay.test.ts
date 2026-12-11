import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { verifyRazorpaySignature } from '../src/lib/integrations/webhooks';

describe('razorpay webhook signature verification', () => {
  it('accepts a valid HMAC-SHA256 signature and rejects invalid or missing secrets', () => {
    const secret = 'rzp_test_webhook_secret_123';
    const rawBody = JSON.stringify({ event: 'payment_link.paid', payload: {} });
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    expect(verifyRazorpaySignature(rawBody, validSig, secret)).toBe(true);
    expect(verifyRazorpaySignature(rawBody, 'deadbeef', secret)).toBe(false);
    expect(verifyRazorpaySignature(rawBody, validSig, undefined)).toBe(false);
    expect(verifyRazorpaySignature(rawBody, null, secret)).toBe(false);
  });
});
