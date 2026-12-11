import { BUSINESS_CONFIG } from '@/config/business';
import { formatIST } from '../time';

export interface HotAlertPayload {
  leadId: string;
  name: string;
  brandName?: string | null;
  services: string[];
  totalScore: number;
  hubspotId?: string | null;
  createdAt: Date;
}

export async function sendTelegramMessage(
  text: string,
  replyMarkup?: Record<string, unknown>
): Promise<{ ok: boolean; sandbox?: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.log('[telegram:sandbox]', text);
    return { ok: true, sandbox: true };
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Telegram API ${res.status}: ${body}`);
  }
  return { ok: true };
}

export async function sendHotLeadTelegramAlert(payload: HotAlertPayload) {
  const crmLink = payload.hubspotId
    ? `https://app.hubspot.com/contacts/record/0-1/${payload.hubspotId}`
    : `${BUSINESS_CONFIG.appUrl}/admin/leads?highlight=${payload.leadId}`;

  const text = [
    `<b>HOT LEAD ALERT</b> (${BUSINESS_CONFIG.name})`,
    `<b>Name:</b> ${escapeHtml(payload.name)}`,
    `<b>Brand:</b> ${escapeHtml(payload.brandName || 'N/A')}`,
    `<b>Services:</b> ${escapeHtml(payload.services.join(', ') || 'Unspecified')}`,
    `<b>Score:</b> ${payload.totalScore.toFixed(1)} / 100`,
    `<b>Created (IST):</b> ${formatIST(payload.createdAt)}`,
    `<b>Record:</b> ${crmLink}`,
  ].join('\n');

  return sendTelegramMessage(text, {
    inline_keyboard: [
      [
        {
          text: 'Mark contacted',
          callback_data: `mark_contacted:${payload.leadId}`,
        },
        {
          text: 'Open Admin',
          url: `${BUSINESS_CONFIG.appUrl}/admin/leads?highlight=${payload.leadId}`,
        },
      ],
    ],
  });
}

export async function sendDeadLetterTelegramAlert(queue: string, jobId: string, error: string) {
  const text = [
    `<b>DEAD-LETTER JOB ALERT</b>`,
    `<b>Queue:</b> ${escapeHtml(queue)}`,
    `<b>Job ID:</b> ${escapeHtml(jobId)}`,
    `<b>Error:</b> ${escapeHtml(error.slice(0, 300))}`,
    `<b>Time (IST):</b> ${formatIST(new Date())}`,
  ].join('\n');

  return sendTelegramMessage(text).catch((err) => {
    console.error('[telegram:dlq-alert-failed]', err);
    return { ok: false, error: String(err) };
  });
}

export async function sendSlaReminderTelegram(
  leadId: string,
  name: string,
  brandName: string | null,
  level: '30m' | '2h'
) {
  const prefix = level === '2h' ? 'ESCALATION (2h SLA MISSED)' : 'SLA REMINDER (30m)';
  const text = [
    `<b>${prefix}</b>`,
    `Hot lead <b>${escapeHtml(name)}</b> (${escapeHtml(brandName || 'No brand')}) still has no contacted_at.`,
    `Admin: ${BUSINESS_CONFIG.appUrl}/admin/leads?highlight=${leadId}`,
  ].join('\n');

  return sendTelegramMessage(text, {
    inline_keyboard: [[{ text: 'Mark contacted', callback_data: `mark_contacted:${leadId}` }]],
  });
}

/**
 * Parses Telegram bot commands:
 * /addlead source=whatsapp name="Priya" brand="GlowCo" email="priya@glow.in" phone="+9198..." services="formulation_existing,label_carton_design"
 * /replied email="priya@glow.in"
 * /sample lead_id="..." type="paid" fee=999 quote=45000
 */
export function parseTelegramCommand(text: string): {
  command: 'addlead' | 'replied' | 'sample' | 'unknown';
  args: Record<string, string>;
} {
  const trimmed = text.trim();
  const spaceIdx = trimmed.indexOf(' ');
  const cmdRaw = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1);

  const args: Record<string, string> = {};
  const regex = /(\w+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rest)) !== null) {
    args[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }

  if (cmdRaw === '/addlead') return { command: 'addlead', args };
  if (cmdRaw === '/replied') return { command: 'replied', args };
  if (cmdRaw === '/sample') return { command: 'sample', args };
  return { command: 'unknown', args };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
