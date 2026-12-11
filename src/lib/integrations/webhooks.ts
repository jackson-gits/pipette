import crypto from 'crypto';

/**
 * Verifies HMAC-SHA256 webhook signature (Cal.com / Brevo / generic HMAC).
 * Rejects missing or mismatched signatures.
 */
export function verifyHmacSha256(
  rawBody: string,
  signatureHeader: string | null,
  secret: string | undefined
): boolean {
  if (!secret || !signatureHeader) return false;
  const cleanedSig = signatureHeader.replace(/^sha256=/i, '').trim();
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  const sigBuf = Buffer.from(cleanedSig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Verifies Stripe webhook signature header `Stripe-Signature` (`t=...,v1=...`).
 */
export function verifyStripeSignature(
  rawBody: string,
  stripeSigHeader: string | null,
  secret: string | undefined,
  toleranceSeconds = 300
): boolean {
  if (!secret || !stripeSigHeader) return false;

  const parts = new Map<string, string>();
  for (const part of stripeSigHeader.split(',')) {
    const [k, v] = part.split('=');
    if (k && v) parts.set(k.trim(), v.trim());
  }

  const timestamp = parts.get('t');
  const v1 = parts.get('v1');
  if (!timestamp || !v1) return false;

  const tsNum = Number(timestamp);
  if (Number.isNaN(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > toleranceSeconds) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');

  const sigBuf = Buffer.from(v1, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Verifies Razorpay webhook signature header `x-razorpay-signature` (HMAC-SHA256 hex of raw body).
 */
export function verifyRazorpaySignature(
  rawBody: string,
  razorpaySigHeader: string | null,
  secret: string | undefined
): boolean {
  return verifyHmacSha256(rawBody, razorpaySigHeader, secret);
}
