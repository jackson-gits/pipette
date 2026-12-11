import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { ingestLead, recordStageTransition } from '@/lib/ingest-service';
import { parseTelegramCommand, sendTelegramMessage } from '@/lib/integrations/telegram';
import { normalizeEmailForMatch } from '@/lib/normalize';
import { ServiceId } from '@/config/business';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

/**
 * Telegram Bot webhook:
 * 1) Inline button callback `mark_contacted:<leadId>` sets contacted_at
 * 2) `/addlead ...` routes WhatsApp / Instagram DM / referral leads through standard ingest
 * 3) `/replied email=...` stops drip and adds engagement points
 * 4) `/sample lead_id=... type=paid fee=... quote=...` marks Stage 5
 */
export async function POST(req: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const headerSecret = req.headers.get('x-telegram-bot-api-secret-token');
  if (expectedSecret && headerSecret !== expectedSecret) {
    return NextResponse.json({ error: 'Invalid Telegram secret token' }, { status: 401 });
  }

  const update = (await req.json()) as {
    callback_query?: {
      id: string;
      data?: string;
    };
    message?: {
      message_id: number;
      text?: string;
    };
  };

  if (update.callback_query?.data?.startsWith('mark_contacted:')) {
    const leadId = update.callback_query.data.split(':')[1];
    await query(
      `UPDATE leads SET contacted_at = COALESCE(contacted_at, now()), updated_at = now() WHERE id = $1`,
      [leadId]
    );
    await sendTelegramMessage(`Marked lead ${leadId} as contacted.`);
    return NextResponse.json({ ok: true, action: 'marked_contacted', leadId });
  }

  const text = update.message?.text;
  if (!text) {
    return NextResponse.json({ ok: true });
  }

  const parsed = parseTelegramCommand(text);

  if (parsed.command === 'addlead') {
    const { name, email, phone, brand, website, instagram, source, services, stage, volume, message } =
      parsed.args;
    if (!name || !email) {
      await sendTelegramMessage('Usage: /addlead source=whatsapp name="Name" email="a@b.com" services="formulation_existing"');
      return NextResponse.json({ ok: false, error: 'Missing name or email' }, { status: 400 });
    }
    const serviceList = (services ? services.split(',') : ['formulation_existing']) as ServiceId[];
    const channel = source === 'instagram_dm' || source === 'referral' ? source : 'whatsapp';

    const res = await ingestLead({
      idempotencyKey: `tg:${update.message?.message_id || Date.now()}`,
      name,
      email,
      phone,
      brandName: brand,
      website,
      instagram,
      brandStage: (stage as 'idea' | 'pre-launch' | 'live') || 'pre-launch',
      expectedVolume: volume || '100_500',
      services: serviceList,
      message,
      consentContact: true,
      consentMarketing: false,
      consentTextVersion: 'telegram-manual-v1',
      origin: channel === 'referral' ? 'referral' : 'inbound',
      channel,
      source: channel,
    });

    await sendTelegramMessage(`Lead ingested (${res.tier.toUpperCase()}, score ${res.totalScore}): ${res.leadId}`);
    return NextResponse.json({ ok: true, ...res });
  }

  if (parsed.command === 'replied' && parsed.args.email) {
    const emailNorm = normalizeEmailForMatch(parsed.args.email);
    const leadRes = await query<{ id: string }>(
      `SELECT id FROM leads WHERE email_norm = $1 AND deleted_at IS NULL LIMIT 1`,
      [emailNorm]
    );
    if (leadRes.rows.length > 0) {
      const leadId = leadRes.rows[0].id;
      await query(
        `INSERT INTO events (lead_id, type, payload, idempotency_key)
         VALUES ($1, 'reply', '{"channel":"telegram_cmd"}'::jsonb, $2)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [leadId, `tg_reply:${leadId}:${update.message?.message_id || Date.now()}`]
      );
      await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId }, `reply-${Date.now()}`);
      await sendTelegramMessage(`Logged reply for ${parsed.args.email}; drip stopped.`);
    }
    return NextResponse.json({ ok: true });
  }

  if (parsed.command === 'sample' && parsed.args.lead_id) {
    const leadId = parsed.args.lead_id;
    await query(
      `UPDATE leads
       SET status = 'sample_or_quote_sent',
           sample_type = COALESCE($2, sample_type),
           sample_fee = COALESCE($3, sample_fee),
           quote_amount = COALESCE($4, quote_amount),
           updated_at = now()
       WHERE id = $1`,
      [
        leadId,
        parsed.args.type === 'paid' ? 'paid' : 'free',
        parsed.args.fee ? Number(parsed.args.fee) : null,
        parsed.args.quote ? Number(parsed.args.quote) : null,
      ]
    );
    await recordStageTransition(leadId, 'sample_or_quote_sent', 'human');
    await sendTelegramMessage(`Marked Stage 5 (sample/quote sent) for lead ${leadId}`);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ ok: true });
}
