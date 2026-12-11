import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { verifyStripeSignature } from '@/lib/integrations/webhooks';
import { normalizeEmailForMatch } from '@/lib/normalize';
import { recordStageTransition } from '@/lib/ingest-service';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

/**
 * Stripe test-mode webhook (signature verified, idempotent by Stripe event.id).
 * `checkout.session.completed` for a paid sample moves the lead to `won`.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get('stripe-signature');
  const secret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!verifyStripeSignature(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Invalid Stripe signature' }, { status: 401 });
  }

  let event: {
    id?: string;
    type?: string;
    data?: {
      object?: {
        id?: string;
        amount_total?: number;
        customer_details?: { email?: string };
        client_reference_id?: string;
        metadata?: { lead_id?: string };
      };
    };
  };

  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!event.id || !event.type) {
    return NextResponse.json({ error: 'Missing event id or type' }, { status: 400 });
  }

  if (event.type !== 'checkout.session.completed') {
    return NextResponse.json({ ok: true, ignored: event.type });
  }

  const session = event.data?.object;
  const email = session?.customer_details?.email;
  const explicitLeadId = session?.metadata?.lead_id || session?.client_reference_id;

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

  const idempotencyKey = `stripe:${event.id}`;
  const inserted = await query(
    `INSERT INTO events (lead_id, type, payload, idempotency_key)
     VALUES ($1, 'stripe_sample_paid', $2::jsonb, $3)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      leadId,
      JSON.stringify({ eventId: event.id, amountTotal: session?.amount_total ?? null }),
      idempotencyKey,
    ]
  );

  if (inserted.rows.length === 0) {
    return NextResponse.json({ ok: true, idempotentReplay: true, leadId });
  }

  const fee = session?.amount_total ? session.amount_total / 100 : null;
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
  await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId }, `stripe-${event.id}`);

  return NextResponse.json({ ok: true, leadId, stage: 'won' });
}
