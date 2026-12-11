import { BUSINESS_CONFIG } from '@/config/business';
import { isReservedTestEmail } from '../normalize';

export interface EmailSendRequest {
  toEmail: string;
  toName: string;
  subject: string;
  textContent: string;
  leadId: string;
  template: string;
  includeUnsubscribe?: boolean;
}

export function buildReplyToEmail(
  leadId: string,
  fromEmail: string,
  replyDomainEnv = process.env.EMAIL_REPLY_TO_DOMAIN
): string {
  const replyDomain = replyDomainEnv?.trim();
  if (replyDomain && !replyDomain.endsWith('.example')) {
    return `lead+${leadId}@${replyDomain}`;
  }
  const atIdx = fromEmail.indexOf('@');
  if (atIdx > 0) {
    const local = fromEmail.slice(0, atIdx).split('+')[0];
    const domain = fromEmail.slice(atIdx + 1);
    return `${local}+lead-${leadId}@${domain}`;
  }
  return fromEmail;
}

/**
 * Sends transactional or consented nurture email via Brevo.
 * Generates a dedicated Reply-To address so replies route into n8n Gmail trigger / reply handler.
 */
export async function sendEmailViaBrevo(req: EmailSendRequest): Promise<{
  ok: boolean;
  sandbox?: boolean;
  messageId?: string;
}> {
  const apiKey = process.env.BREVO_API_KEY;
  const fromEmail = process.env.EMAIL_FROM || 'hello@placeholder-serum-domain.example';
  const replyToEmail = buildReplyToEmail(req.leadId, fromEmail);

  const unsubLine = req.includeUnsubscribe
    ? `\n\n---\nTo unsubscribe from follow-up emails: ${BUSINESS_CONFIG.appUrl}/api/webhooks/brevo?action=unsubscribe&email=${encodeURIComponent(req.toEmail)}`
    : '';

  if (!apiKey || isReservedTestEmail(req.toEmail)) {
    console.log(`[brevo:sandbox] to=${req.toEmail} replyTo=${replyToEmail} subject="${req.subject}"`);
    return { ok: true, sandbox: true, messageId: `sandbox_${Date.now()}` };
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: BUSINESS_CONFIG.name, email: fromEmail },
      to: [{ email: req.toEmail, name: req.toName }],
      replyTo: { email: replyToEmail, name: BUSINESS_CONFIG.name },
      subject: req.subject,
      textContent: req.textContent + unsubLine,
      tags: [req.template, `lead:${req.leadId}`],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Brevo HTTP ${res.status}: ${body}`);
  }

  const data = (await res.json()) as { messageId?: string };
  return { ok: true, messageId: data.messageId };
}

export async function deleteContactFromBrevo(email: string): Promise<{ deleted: boolean }> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) return { deleted: true };

  const res = await fetch(`https://api.brevo.com/v3/contacts/${encodeURIComponent(email)}`, {
    method: 'DELETE',
    headers: { 'api-key': apiKey },
  });
  return { deleted: res.ok || res.status === 404 };
}
