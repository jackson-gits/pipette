import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { HUBSPOT_STAGE_TO_STATUS, verifyHubSpotSignature } from '@/lib/integrations/hubspot';
import { recordStageTransition } from '@/lib/ingest-service';

/**
 * HubSpot webhook receiver (two-way stage sync with loop prevention).
 * HubSpot owns deal stage & lost_reason; Postgres owns scores, tier, consent, contacted_at.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const v3Sig = req.headers.get('x-hubspot-signature-v3');
  const v1Sig = req.headers.get('x-hubspot-signature');
  const timestamp = req.headers.get('x-hubspot-request-timestamp');

  const proto = req.headers.get('x-forwarded-proto') || req.nextUrl.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const forwardedUrl = host
    ? `${proto}://${host}${req.nextUrl.pathname}${req.nextUrl.search}`
    : req.url;

  const isValid = v3Sig
    ? verifyHubSpotSignature(rawBody, v3Sig, process.env.HUBSPOT_CLIENT_SECRET, {
        method: req.method,
        url: forwardedUrl,
        timestamp,
        isV3: true,
      }) ||
      verifyHubSpotSignature(rawBody, v3Sig, process.env.HUBSPOT_CLIENT_SECRET, {
        method: req.method,
        url: req.url,
        timestamp,
        isV3: true,
      })
    : verifyHubSpotSignature(rawBody, v1Sig);

  if (!isValid) {
    return NextResponse.json({ error: 'Invalid HubSpot signature' }, { status: 401 });
  }

  let events: Array<{
    eventId?: string | number;
    objectId?: string | number;
    propertyName?: string;
    propertyValue?: string;
    changeSource?: string;
  }>;

  try {
    const parsed = JSON.parse(rawBody);
    events = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  let processed = 0;

  for (const ev of events) {
    // Loop prevention: ignore changes originated by our own API token / Postgres sync
    if (ev.changeSource === 'INTEGRATION' || ev.changeSource === 'postgres') {
      continue;
    }

    const hubspotId = ev.objectId ? String(ev.objectId) : null;
    if (!hubspotId) continue;

    const leadRes = await query<{ id: string }>(
      `SELECT id FROM leads WHERE hubspot_id = $1 AND deleted_at IS NULL LIMIT 1`,
      [hubspotId]
    );
    if (leadRes.rows.length === 0) continue;
    const leadId = leadRes.rows[0].id;

    const idempotencyKey = `hubspot:${ev.eventId || `${hubspotId}:${ev.propertyName}:${ev.propertyValue}`}`;
    const evInsert = await query(
      `INSERT INTO events (lead_id, type, payload, idempotency_key)
       VALUES ($1, 'hubspot_webhook', $2::jsonb, $3)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [leadId, JSON.stringify(ev), idempotencyKey]
    );

    if (evInsert.rows.length === 0) continue;

    if (ev.propertyName === 'dealstage' || ev.propertyName === 'hs_lead_status') {
      const mapped = HUBSPOT_STAGE_TO_STATUS[String(ev.propertyValue || '').toLowerCase()];
      if (mapped) {
        await query(`UPDATE leads SET status = $2, updated_at = now() WHERE id = $1`, [
          leadId,
          mapped,
        ]);
        if (['qualified', 'consultation_booked', 'sample_or_quote_sent', 'won'].includes(mapped)) {
          await recordStageTransition(leadId, mapped, 'webhook');
        }
      }
    } else if (ev.propertyName === 'closed_lost_reason') {
      const reason = ['no_budget', 'unresponsive', 'went_elsewhere', 'timing'].includes(
        String(ev.propertyValue)
      )
        ? String(ev.propertyValue)
        : 'other';
      await query(
        `UPDATE leads SET status = 'lost', lost_reason = $2, updated_at = now() WHERE id = $1`,
        [leadId, reason]
      );
    }

    processed += 1;
  }

  return NextResponse.json({ ok: true, processed });
}
