import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/db/client';
import { requireAdminAuth } from '@/lib/admin-auth';
import { ingestLead, recordStageTransition } from '@/lib/ingest-service';
import { ServiceId } from '@/config/business';
import { DEFAULT_WEIGHTS } from '@/lib/scoring';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

export async function GET(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  const leadId = req.nextUrl.searchParams.get('leadId');
  if (leadId) {
    try {
      const [leadRes, subsRes, qualRes, enrichRes, signalsRes, eventsRes, historyRes, msgsRes, costRes] =
        await Promise.all([
          query(`SELECT * FROM leads WHERE id = $1 AND deleted_at IS NULL`, [leadId]),
          query(`SELECT * FROM submissions WHERE lead_id = $1 ORDER BY created_at DESC`, [leadId]),
          query(`SELECT * FROM qualification WHERE lead_id = $1 ORDER BY created_at DESC`, [leadId]),
          query(
            `SELECT * FROM enrichment WHERE subject_type = 'lead' AND subject_id = $1 ORDER BY waterfall_step ASC, created_at DESC`,
            [leadId]
          ),
          query(
            `SELECT * FROM signals WHERE subject_type = 'lead' AND subject_id = $1 ORDER BY detected_at DESC`,
            [leadId]
          ),
          query(`SELECT * FROM events WHERE lead_id = $1 ORDER BY occurred_at DESC LIMIT 30`, [leadId]),
          query(`SELECT * FROM stage_history WHERE lead_id = $1 ORDER BY entered_at ASC`, [leadId]),
          query(`SELECT * FROM messages WHERE lead_id = $1 ORDER BY sent_at DESC`, [leadId]),
          query(`SELECT * FROM cost_ledger WHERE subject_id = $1 ORDER BY created_at DESC`, [leadId]),
        ]);

      if (leadRes.rows.length === 0) {
        return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
      }

      return NextResponse.json({
        lead: leadRes.rows[0],
        submissions: subsRes.rows,
        qualifications: qualRes.rows,
        enrichments: enrichRes.rows,
        signals: signalsRes.rows,
        events: eventsRes.rows,
        stageHistory: historyRes.rows,
        messages: msgsRes.rows,
        costLedger: costRes.rows,
      });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Detail fetch failed' },
        { status: 500 }
      );
    }
  }

  const includeTest = req.nextUrl.searchParams.get('includeTest') === 'true';
  const tier = req.nextUrl.searchParams.get('tier');
  const status = req.nextUrl.searchParams.get('status');
  const q = req.nextUrl.searchParams.get('q')?.trim();
  const limitRaw = Number(req.nextUrl.searchParams.get('limit') || '100');
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(300, limitRaw)) : 100;

  try {
    const conditions = ['l.deleted_at IS NULL'];
    const params: unknown[] = [];

    if (!includeTest) {
      conditions.push('l.is_test = false');
    }
    if (tier && ['hot', 'warm', 'cold'].includes(tier)) {
      params.push(tier);
      conditions.push(`l.tier = $${params.length}`);
    }
    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`l.status = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      conditions.push(
        `(l.name ILIKE $${params.length} OR l.email ILIKE $${params.length} OR COALESCE(l.brand_name, '') ILIKE $${params.length})`
      );
    }

    params.push(limit);

    const leadsRes = await query(
      `SELECT
         l.id, l.created_at, l.name, l.email, l.phone_e164, l.brand_name,
         l.website_domain, l.instagram, l.brand_stage, l.expected_volume,
         l.timeline, l.origin, l.channel, l.source, l.status, l.tier,
         l.fit_score, l.engagement_score, l.total_score,
         l.contacted_at, l.hot_alerted_at, l.hubspot_id, l.lost_reason,
         l.sample_type, l.sample_fee, l.shipping_address, l.quote_amount,
         l.marketing_consent, l.is_test,
         COALESCE(sub.services, '{}') AS services,
         q.output AS llm_output,
         q.model AS llm_model
       FROM leads l
       LEFT JOIN LATERAL (
         SELECT services FROM submissions s WHERE s.lead_id = l.id ORDER BY s.created_at DESC LIMIT 1
       ) sub ON true
       LEFT JOIN LATERAL (
         SELECT output, model FROM qualification qual WHERE qual.lead_id = l.id ORDER BY qual.created_at DESC LIMIT 1
       ) q ON true
       WHERE ${conditions.join(' AND ')}
       ORDER BY l.created_at DESC
       LIMIT $${params.length}`,
      params
    );

    const reviewRes = await query(
      `SELECT rq.id, rq.lead_id, rq.matched_lead_id, rq.similarity, rq.reviewed,
              l1.brand_name AS lead_brand, l1.email AS lead_email,
              l2.brand_name AS matched_brand, l2.email AS matched_email
       FROM review_queue rq
       JOIN leads l1 ON l1.id = rq.lead_id
       JOIN leads l2 ON l2.id = rq.matched_lead_id
       WHERE rq.reviewed = false AND l1.deleted_at IS NULL AND l2.deleted_at IS NULL
       ORDER BY rq.created_at DESC
       LIMIT 25`
    );

    return NextResponse.json({
      leads: leadsRes.rows,
      reviewQueue: reviewRes.rows,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Database unavailable' },
      { status: 500 }
    );
  }
}

const ManualLeadSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().optional().nullable(),
  brandName: z.string().optional().nullable(),
  website: z.string().optional().nullable(),
  instagram: z.string().optional().nullable(),
  brandStage: z.enum(['idea', 'pre-launch', 'live']).optional().nullable(),
  expectedVolume: z.string().optional().nullable(),
  timeline: z.string().optional().nullable(),
  region: z.string().optional().nullable(),
  services: z.array(z.string()).min(1),
  message: z.string().optional().nullable(),
  channel: z.enum(['whatsapp', 'instagram_dm', 'referral', 'manual']).default('whatsapp'),
  consentMarketing: z.boolean().default(false),
  isTest: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const parsed = ManualLeadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const res = await ingestLead({
      idempotencyKey: crypto.randomUUID(),
      name: parsed.data.name,
      email: parsed.data.email,
      phone: parsed.data.phone,
      brandName: parsed.data.brandName,
      website: parsed.data.website,
      instagram: parsed.data.instagram,
      brandStage: parsed.data.brandStage,
      expectedVolume: parsed.data.expectedVolume,
      timeline: parsed.data.timeline,
      region: parsed.data.region,
      services: parsed.data.services as ServiceId[],
      message: parsed.data.message,
      consentContact: true,
      consentMarketing: parsed.data.consentMarketing,
      consentTextVersion: 'manual-admin-v1',
      origin: parsed.data.channel === 'referral' ? 'referral' : 'inbound',
      channel: parsed.data.channel,
      source: parsed.data.channel,
      isTest: parsed.data.isTest,
    });

    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Manual add failed' },
      { status: 500 }
    );
  }
}

const PatchLeadSchema = z.object({
  leadId: z.string().uuid(),
  action: z.enum([
    'mark_contacted',
    'mark_sample_sent',
    'mark_lost',
    'resolve_review',
    'approve_review',
    'disqualify_lead',
    'add_signal',
  ]),
  sampleType: z.enum(['free', 'paid']).optional(),
  sampleFee: z.number().nonnegative().optional(),
  shippingAddress: z.string().optional(),
  quoteAmount: z.number().nonnegative().optional(),
  lostReason: z.enum(['no_budget', 'unresponsive', 'went_elsewhere', 'timing', 'other']).optional(),
  reviewId: z.string().uuid().optional(),
  signalType: z.enum(['new_launch', 'new_store', 'active_ads', 'hiring']).optional(),
  evidenceUrl: z.string().url().optional(),
});

export async function PATCH(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const parsed = PatchLeadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const d = parsed.data;
    if (d.action === 'mark_contacted') {
      await query(
        `UPDATE leads SET contacted_at = COALESCE(contacted_at, now()), updated_at = now() WHERE id = $1`,
        [d.leadId]
      );
      return NextResponse.json({ ok: true });
    }

    if (d.action === 'mark_sample_sent') {
      await query(
        `UPDATE leads
         SET status = 'sample_or_quote_sent',
             sample_type = COALESCE($2, sample_type),
             sample_fee = COALESCE($3, sample_fee),
             shipping_address = COALESCE($4, shipping_address),
             quote_amount = COALESCE($5, quote_amount),
             updated_at = now()
         WHERE id = $1`,
        [d.leadId, d.sampleType || null, d.sampleFee ?? null, d.shippingAddress || null, d.quoteAmount ?? null]
      );
      await recordStageTransition(d.leadId, 'sample_or_quote_sent', 'human');
      await query(
        `INSERT INTO events (lead_id, type, payload) VALUES ($1, 'sample_requested', $2::jsonb)`,
        [
          d.leadId,
          JSON.stringify({
            sampleType: d.sampleType,
            sampleFee: d.sampleFee,
            shippingAddress: d.shippingAddress,
            quoteAmount: d.quoteAmount,
          }),
        ]
      );
      await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId: d.leadId }, `sample_${Date.now()}`);
      return NextResponse.json({ ok: true });
    }

    if (d.action === 'mark_lost') {
      await query(
        `UPDATE leads SET status = 'lost', lost_reason = $2, updated_at = now() WHERE id = $1`,
        [d.leadId, d.lostReason || 'other']
      );
      await recordStageTransition(d.leadId, 'lost', 'human');
      await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId: d.leadId }, `lost_${Date.now()}`);
      return NextResponse.json({ ok: true });
    }

    if (d.action === 'approve_review') {
      await recordStageTransition(d.leadId, 'qualified', 'human', 'qualified', true);
      await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId: d.leadId }, `approve_${Date.now()}`);
      return NextResponse.json({ ok: true });
    }

    if (d.action === 'disqualify_lead') {
      await query(
        `UPDATE leads SET status = 'disqualified', updated_at = now() WHERE id = $1`,
        [d.leadId]
      );
      await recordStageTransition(d.leadId, 'disqualified', 'human');
      await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId: d.leadId }, `dq_${Date.now()}`);
      return NextResponse.json({ ok: true });
    }

    if (d.action === 'add_signal') {
      if (!d.signalType || !d.evidenceUrl) {
        return NextResponse.json(
          { error: 'signalType and valid evidenceUrl are required' },
          { status: 400 }
        );
      }
      const pts = DEFAULT_WEIGHTS.signalPoints[d.signalType];
      await query(
        `INSERT INTO signals (subject_type, subject_id, type, evidence_url, points)
         VALUES ('lead', $1, $2, $3, $4)`,
        [d.leadId, d.signalType, d.evidenceUrl, pts]
      );
      await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId: d.leadId }, `signal_${Date.now()}`);
      return NextResponse.json({ ok: true, points: pts });
    }

    if (d.action === 'resolve_review' && d.reviewId) {
      await query(`UPDATE review_queue SET reviewed = true WHERE id = $1`, [d.reviewId]);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Update failed' },
      { status: 500 }
    );
  }
}
