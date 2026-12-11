import { describe, expect, it } from 'vitest';
import { buildReplyToEmail, sendEmailViaBrevo } from '@/lib/integrations/brevo';

describe('Brevo email adapter', () => {
  it('builds dedicated Reply-To addresses with lead ID tag', () => {
    expect(buildReplyToEmail('lead-123', 'hello@serum.in', '')).toBe(
      'hello+lead-lead-123@serum.in'
    );
    expect(buildReplyToEmail('lead-123', 'hello@serum.in', 'reply.serum.in')).toBe(
      'lead+lead-123@reply.serum.in'
    );
  });

  it('uses sandbox mode for reserved .example/.invalid test emails even when BREVO_API_KEY is set', async () => {
    const prevKey = process.env.BREVO_API_KEY;
    process.env.BREVO_API_KEY = 'xkeysib-test-key';
    try {
      const res = await sendEmailViaBrevo({
        toEmail: 'founder@testbrand.example',
        toName: 'Test Founder',
        subject: 'Test',
        textContent: 'Hello',
        leadId: 'lead-123',
        template: 'standard_ack',
      });
      expect(res.ok).toBe(true);
      expect(res.sandbox).toBe(true);
    } finally {
      if (prevKey === undefined) delete process.env.BREVO_API_KEY;
      else process.env.BREVO_API_KEY = prevKey;
    }
  });
});
