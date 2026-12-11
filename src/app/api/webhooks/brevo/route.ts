import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { verifyHmacSha256 } from '@/lib/integrations/webhooks';
import { normalizeEmailForMatch } from '@/lib/normalize';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

/**
 * Brevo email event webhook (delivered, opened, click, hard_bounce, unsubscribed)
 * + GET unsubscribe endpoint for single-click email opt-out.
 */
export async function GET(req: NextRequest) {
  const action = req.nextUrl.searchParams.get('action');
  const email = req.nextUrl.searchParams.get('email');
  if (action === 'unsubscribe' && email) {
    const emailNorm = normalizeEmailForMatch(email);
    await query(
      `INSERT INTO suppression_list (email_or_domain, reason) VALUES ($1, 'unsubscribe')
       ON CONFLICT (email_or_domain) DO UPDATE SET reason = 'unsubscribe'`,
      [emailNorm]
    );
    await query(
      `UPDATE leads SET marketing_consent = false, tier = 'cold', updated_at = now() WHERE email_norm = $1`,
      [emailNorm]
    );
    return new NextResponse('You have been unsubscribed from all follow-up emails.', {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
  return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get('x-brevo-signature');
  const secret = process.env.BREVO_WEBHOOK_SECRET;

  if (!verifyHmacSha256(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Invalid Brevo signature' }, { status: 401 });
  }

  let payload: {
    event?: string;
    email?: string;
    'message-id'?: string;
    id?: string | number;
  };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const email = payload.email;
  const eventType = String(payload.event || '').toLowerCase();
  if (!email || !eventType) {
    return NextResponse.json({ error: 'Missing email or event' }, { status: 400 });
  }

  const emailNorm = normalizeEmailForMatch(email);
  const leadRes = await query<{ id: string }>(
    `SELECT id FROM leads WHERE email_norm = $1 AND deleted_at IS NULL LIMIT 1`,
    [emailNorm]
  );

  if (eventType === 'hard_bounce' || eventType === 'blocked' || eventType === 'unsubscribed') {
    const reason = eventType === 'unsubscribed' ? 'unsubscribe' : 'bounce';
    await query(
      `INSERT INTO suppression_list (email_or_domain, reason) VALUES ($1, $2)
       ON CONFLICT (email_or_domain) DO UPDATE SET reason = EXCLUDED.reason`,
      [emailNorm, reason]
    );
    if (leadRes.rows.length > 0) {
      await query(
        `UPDATE leads SET tier = 'cold', marketing_consent = false, updated_at = now() WHERE id = $1`,
        [leadRes.rows[0].id]
      );
    }
  }

  if (leadRes.rows.length > 0) {
    const leadId = leadRes.rows[0].id;
    const mappedType =
      eventType === 'opened' || eventType === 'unique_opened'
        ? 'email_opened'
        : eventType === 'click'
          ? 'link_clicked'
          : eventType;

    const idempotencyKey = `brevo:${payload['message-id'] || payload.id || Date.now()}:${eventType}`;
    await query(
      `INSERT INTO events (lead_id, type, payload, idempotency_key)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [leadId, mappedType, JSON.stringify(payload), idempotencyKey]
    );

    if (mappedType === 'email_opened' || mappedType === 'link_clicked') {
      await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId }, `brevo-${Date.now()}`);
    }
  }

  return NextResponse.json({ ok: true });
}
