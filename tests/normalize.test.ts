import { describe, expect, it } from 'vitest';
import {
  extractWebsiteDomain,
  isDisposableEmail,
  isReservedTestEmail,
  normalizeEmailForMatch,
  normalizeInstagramHandle,
  normalizePhoneE164,
} from '@/lib/normalize';

describe('Normalization and deduplication keys', () => {
  it('strips +tags and lowercases email for matching', () => {
    expect(normalizeEmailForMatch('Founder+utm@BrandSerum.IN ')).toBe('founder@brandserum.in');
    expect(normalizeEmailForMatch('priya.sharma+test@gmail.com')).toBe('priyasharma@gmail.com');
  });

  it('normalizes Indian mobile and international numbers to E.164', () => {
    expect(normalizePhoneE164('98765 43210')).toBe('+919876543210');
    expect(normalizePhoneE164('09876543210')).toBe('+919876543210');
    expect(normalizePhoneE164('+1 (415) 555-2671')).toBe('+14155552671');
    expect(normalizePhoneE164('123')).toBeNull();
  });

  it('extracts clean website domains without www', () => {
    expect(extractWebsiteDomain('https://www.GlowSerum.co.in/shop?utm=1')).toBe('glowserum.co.in');
    expect(extractWebsiteDomain('glowserum.com')).toBe('glowserum.com');
    expect(extractWebsiteDomain('not a url')).toBeNull();
  });

  it('normalizes Instagram handles from URLs or @handles', () => {
    expect(normalizeInstagramHandle('https://instagram.com/Glow.Serums/?hl=en')).toBe('glow.serums');
    expect(normalizeInstagramHandle('@GlowSerums')).toBe('glowserums');
  });

  it('detects disposable email domains and reserved RFC 2606 test domains', () => {
    expect(isDisposableEmail('fake@mailinator.com')).toBe(true);
    expect(isDisposableEmail('founder@skincarebrand.in')).toBe(false);
    expect(isReservedTestEmail('founder99@outbound99.example')).toBe(true);
    expect(isReservedTestEmail('test@brand.invalid')).toBe(true);
    expect(isReservedTestEmail('founder@example.com')).toBe(true);
    expect(isReservedTestEmail('founder@skincarebrand.in')).toBe(false);
  });
});
