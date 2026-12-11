import crypto from 'crypto';
import dns from 'dns/promises';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'temp-mail.org',
  'tempmail.com',
  'yopmail.com',
  'throwawaymail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
  'dispostable.com',
]);

/**
 * Normalizes an email for deduplication matching ONLY:
 * lowercase, trimmed, and strips "+tag" subaddressing (never overwrites stored email).
 */
export function normalizeEmailForMatch(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex <= 0) return trimmed;
  let local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  const plusIdx = local.indexOf('+');
  if (plusIdx !== -1) {
    local = local.slice(0, plusIdx);
  }
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function extractEmailDomain(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return null;
  return trimmed.slice(atIndex + 1);
}

export function isDisposableEmail(email: string): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  return DISPOSABLE_DOMAINS.has(domain);
}

const RESERVED_TEST_TLDS = ['.example', '.invalid', '.test', '.localhost'];

/** Returns true for RFC 2606 / synthetic test email domains that must not hit live external CRM/email APIs. */
export function isReservedTestEmail(email: string): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  return (
    domain === 'example.com' ||
    domain === 'example.org' ||
    domain === 'example.net' ||
    RESERVED_TEST_TLDS.some((tld) => domain.endsWith(tld))
  );
}

/**
 * Normalizes phone number into E.164 format.
 * Defaults 10-digit numbers starting with 6-9 to +91 (India) if no country code given.
 */
export function normalizePhoneE164(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  if (hasPlus) return `+${digits}`;
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  return `+${digits}`;
}

/** Extracts clean lowercase hostname without www. */
export function extractWebsiteDomain(input?: string | null): string | null {
  if (!input) return null;
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  try {
    const withProto = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
    const url = new URL(withProto);
    const host = url.hostname.replace(/^www\./, '');
    return host.includes('.') ? host : null;
  } catch {
    return null;
  }
}

export function normalizeInstagramHandle(input?: string | null): string | null {
  if (!input) return null;
  const cleaned = input
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0]
    .toLowerCase();
  return cleaned || null;
}

export function hashIp(ip: string): string {
  const salt = process.env.IP_HASH_SALT || 'default-dev-salt';
  return crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex');
}

export async function checkEmailMx(email: string, timeoutMs = 2500): Promise<{ valid: boolean; skipped?: boolean }> {
  const domain = extractEmailDomain(email);
  if (!domain) return { valid: false };
  try {
    const lookup = dns.resolveMx(domain);
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('MX lookup timeout')), timeoutMs)
    );
    const records = await Promise.race([lookup, timeout]);
    return { valid: Array.isArray(records) && records.length > 0 };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      return { valid: false };
    }
    // Network offline / timeout -> don't hard-reject valid users, flag as skipped
    return { valid: true, skipped: true };
  }
}
