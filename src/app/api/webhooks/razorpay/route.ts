import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { verifyRazorpaySignature } from '@/lib/integrations/webhooks';
import { normalizeEmailForMatch } from '@/lib/normalize';
import { recordStageTransition } from '@/lib/ingest-service';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

interface RazorpayWebhookBody {
  event?: string;
  created_at?: number;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        amount?: number;
        email?: string;
        notes?: Record<string, string>;
      };
    };
    payment_link?: {
      entity?: {
        id?: string;
        amount?: number;
        amount_paid?: number;
        reference_id?: string;
        customer?: { email?: string };
        notes?: Record<string, string>;
      };
    };
  };
}

/**
 * Razorpay webhook (signature verified via `x-razorpay-signature`, idempotent by event/payment id).
 * `payment_link.paid` / `payment.captured` for a paid sample moves the lead to `won`.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get('x-razorpay-signature');
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!verifyRazorpaySignature(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Invalid Razorpay signature' }, { status: 401 });
  }

  let body: RazorpayWebhookBody;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const eventType = body.event;
  if (!eventType) {
    return NextResponse.json({ error: 'Missing event type' }, { status: 400 });
  }

  if (eventType !== 'payment_link.paid' && eventType !== 'payment.captured' && eventType !== 'order.paid') {
    return NextResponse.json({ ok: true, ignored: eventType });
  }

  const payment = body.payload?.payment?.entity;
  const paymentLink = body.payload?.payment_link?.entity;
  const entityId =
    req.headers.get('x-razorpay-event-id') ||
    payment?.id ||
    paymentLink?.id ||
    `${eventType}:${body.created_at || Date.now()}`;

  const email = paymentLink?.customer?.email || payment?.email;
  const explicitLeadId =
    paymentLink?.notes?.lead_id ||
    payment?.notes?.lead_id ||
    paymentLink?.reference_id;

  let leadId = explicitLeadId || null;
  if (!leadId && email) {
    const emailNorm = normalizeEmailForMatch(email);
    const res = await query<{ id: string }>(
      `SELECT id FROM leads WHERE email_norm = $1 AND deleted_at IS NULL LIMIT 1`,
      [emailNorm]
    );
    leadId = res.rows[0]?.id || null;
  }

  if (!leadId) {
    return NextResponse.json({ ok: true, matched: false });
  }

  const amountPaise = paymentLink?.amount_paid ?? paymentLink?.amount ?? payment?.amount ?? null;
  const idempotencyKey = `razorpay:${entityId}`;
  const inserted = await query(
    `INSERT INTO events (lead_id, type, payload, idempotency_key)
     VALUES ($1, 'razorpay_sample_paid', $2::jsonb, $3)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      leadId,
      JSON.stringify({ eventType, entityId, amountPaise }),
      idempotencyKey,
    ]
  );

  if (inserted.rows.length === 0) {
    return NextResponse.json({ ok: true, idempotentReplay: true, leadId });
  }

  const fee = typeof amountPaise === 'number' ? amountPaise / 100 : null;
  await query(
    `UPDATE leads
     SET status = 'won',
         sample_type = COALESCE(sample_type, 'paid'),
         sample_fee = COALESCE(sample_fee, $2),
         updated_at = now()
     WHERE id = $1`,
    [leadId, fee]
  );

  await recordStageTransition(leadId, 'won', 'webhook');
  await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId }, `razorpay-${entityId}`);

  return NextResponse.json({ ok: true, leadId, stage: 'won' });
}
