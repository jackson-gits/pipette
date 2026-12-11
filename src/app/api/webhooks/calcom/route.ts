import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { verifyHmacSha256 } from '@/lib/integrations/webhooks';
import { normalizeEmailForMatch } from '@/lib/normalize';
import { recordStageTransition } from '@/lib/ingest-service';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

/**
 * Cal.com booking webhook (signature verified, idempotent by booking/trigger UID).
 * Moves lead to `consultation_booked`, adds `calcom_booked` (+20 engagement), triggers rescore.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const sig = req.headers.get('x-cal-signature-256');
  const secret = process.env.CALCOM_WEBHOOK_SECRET;

  if (!verifyHmacSha256(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Invalid Cal.com signature' }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const triggerEvent = String(payload.triggerEvent || 'BOOKING_CREATED');
  const booking = (payload.payload || payload) as Record<string, unknown>;
  const bookingId = String(booking.uid || booking.bookingId || payload.id || '');
  if (!bookingId) {
    return NextResponse.json({ error: 'Missing booking id' }, { status: 400 });
  }

  const attendees = Array.isArray(booking.attendees) ? booking.attendees : [];
  const attendeeEmail =
    (attendees[0] as { email?: string } | undefined)?.email ||
    (typeof booking.email === 'string' ? booking.email : null);

  if (!attendeeEmail) {
    return NextResponse.json({ error: 'No attendee email in Cal.com payload' }, { status: 400 });
  }

  const emailNorm = normalizeEmailForMatch(attendeeEmail);
  const idempotencyKey = `calcom:${triggerEvent}:${bookingId}`;

  const leadRes = await query<{ id: string }>(
    `SELECT id FROM leads WHERE email_norm = $1 AND deleted_at IS NULL LIMIT 1`,
    [emailNorm]
  );

  if (leadRes.rows.length === 0) {
    return NextResponse.json({ ok: true, matched: false });
  }

  const leadId = leadRes.rows[0].id;
  const inserted = await query(
    `INSERT INTO events (lead_id, type, payload, idempotency_key)
     VALUES ($1, 'calcom_booked', $2::jsonb, $3)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [leadId, JSON.stringify({ bookingId, triggerEvent }), idempotencyKey]
  );

  if (inserted.rows.length === 0) {
    return NextResponse.json({ ok: true, idempotentReplay: true, leadId });
  }

  await recordStageTransition(leadId, 'consultation_booked', 'webhook', 'consultation_booked');
  await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId }, `calcom-${bookingId}`);

  return NextResponse.json({ ok: true, leadId, stage: 'consultation_booked' });
}
