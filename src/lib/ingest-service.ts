import { PoolClient } from 'pg';
import { query, withTransaction } from '@/db/client';
import { ServiceId } from '@/config/business';
import {
  checkEmailMx,
  extractWebsiteDomain,
  hashIp,
  isDisposableEmail,
  normalizeEmailForMatch,
  normalizeInstagramHandle,
  normalizePhoneE164,
} from './normalize';
import { calculateLeadScore, Tier } from './scoring';
import { enqueueLeadPipeline } from './queue/enqueue';

export interface IngestLeadInput {
  idempotencyKey: string;
  name: string;
  email: string;
  phone?: string | null;
  brandName?: string | null;
  website?: string | null;
  instagram?: string | null;
  brandStage?: 'idea' | 'pre-launch' | 'live' | null;
  hasFormula?: boolean;
  hasPackaging?: boolean;
  expectedVolume?: string | null;
  timeline?: string | null;
  budgetSignal?: string | null;
  region?: string | null;
  services: ServiceId[];
  message?: string | null;
  consentContact: boolean;
  consentMarketing?: boolean;
  consentTextVersion: string;
  ip?: string | null;
  origin?: 'inbound' | 'outbound' | 'referral';
  channel?: string;
  source?: string | null;
  medium?: string | null;
  campaign?: string | null;
  firstTouch?: Record<string, unknown>;
  lastTouch?: Record<string, unknown>;
  anonymousId?: string | null;
  isTest?: boolean;
  suspectSpam?: boolean;
  suspectReasons?: string[];
}

export interface IngestLeadResult {
  leadId: string;
  submissionId: string;
  deduplicated: boolean;
  idempotentReplay: boolean;
  status: string;
  tier: Tier;
  totalScore: number;
  queued: boolean;
  fallbackToPostgres: boolean;
  nearMatchQueued: boolean;
}

/**
 * Shared idempotent, deduplicating ingest path used by:
 * 1) Public web quote form (/api/ingest)
 * 2) Telegram /addlead manual entry
 * 3) Outbound target replies promoted to leads
 */
export async function ingestLead(input: IngestLeadInput): Promise<IngestLeadResult> {
  const emailNorm = normalizeEmailForMatch(input.email);
  const phoneE164 = normalizePhoneE164(input.phone);
  const websiteDomain = extractWebsiteDomain(input.website);
  const igHandle = normalizeInstagramHandle(input.instagram);
  const ipHash = input.ip ? hashIp(input.ip) : null;

  const disposable = isDisposableEmail(input.email);
  const mxCheck = disposable ? { valid: false } : await checkEmailMx(input.email);
  const suspectReasons = [...(input.suspectReasons || [])];
  if (disposable) suspectReasons.push('disposable_email');
  if (!mxCheck.valid && !mxCheck.skipped) suspectReasons.push('invalid_mx');

  const isSuspect = Boolean(input.suspectSpam) || suspectReasons.length > 0;

  // Initial synchronous score so strong complete forms can be tiered immediately
  const initialScore = calculateLeadScore({
    services: input.services,
    brandStage: input.brandStage,
    expectedVolume: input.expectedVolume,
    timeline: input.timeline,
    budgetSignal: input.budgetSignal,
    websiteOrInstagramReachable: Boolean(websiteDomain || igHandle),
    region: input.region,
  });

  const result = await withTransaction(async (client: PoolClient) => {
    // 1. Idempotency check on submissions.idempotency_key
    const existingSub = await client.query<{
      id: string;
      lead_id: string;
      status: string;
      tier: Tier;
      total_score: string;
    }>(
      `SELECT s.id, s.lead_id, l.status, l.tier, l.total_score
       FROM submissions s
       JOIN leads l ON l.id = s.lead_id
       WHERE s.idempotency_key = $1`,
      [input.idempotencyKey]
    );

    if (existingSub.rows.length > 0) {
      const row = existingSub.rows[0];
      return {
        leadId: row.lead_id,
        submissionId: row.id,
        deduplicated: false,
        idempotentReplay: true,
        status: row.status,
        tier: row.tier,
        totalScore: Number(row.total_score),
        nearMatchQueued: false,
        ingestLogId: undefined as string | undefined,
      };
    }

    // 2. Exact deduplication by email_norm, phone_e164, or website_domain
    const matchedLead = await client.query<{
      id: string;
      status: string;
      tier: Tier;
      total_score: string;
      is_existing_client: boolean;
    }>(
      `SELECT id, status, tier, total_score, is_existing_client
       FROM leads
       WHERE deleted_at IS NULL
         AND (
           email_norm = $1
           OR ($2::text IS NOT NULL AND phone_e164 = $2)
           OR ($3::text IS NOT NULL AND website_domain = $3)
         )
       ORDER BY created_at ASC
       LIMIT 1`,
      [emailNorm, phoneE164, websiteDomain]
    );

    let leadId: string;
    let status: string;
    let tier: Tier;
    let totalScore: number;
    let deduplicated = false;
    let nearMatchQueued = false;

    if (matchedLead.rows.length > 0) {
      const existing = matchedLead.rows[0];
      leadId = existing.id;
      status = existing.status;
      tier = existing.tier;
      totalScore = Number(existing.total_score);
      deduplicated = true;

      // Returning lead adds an event & submission without creating a duplicate lead row
      await client.query(
        `INSERT INTO events (lead_id, type, payload, idempotency_key)
         VALUES ($1, 'returning_submission', $2::jsonb, $3)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          leadId,
          JSON.stringify({ services: input.services, origin: input.origin || 'inbound' }),
          `ret_sub:${input.idempotencyKey}`,
        ]
      );

      if (input.consentMarketing) {
        await client.query(`UPDATE leads SET marketing_consent = true, updated_at = now() WHERE id = $1`, [
          leadId,
        ]);
      }
    } else {
      status = isSuspect ? 'review' : 'new';
      tier = initialScore.tier;
      totalScore = initialScore.totalScore;
      const dedupeKey = `${emailNorm}|${phoneE164 || ''}|${websiteDomain || ''}`;

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO leads (
          name, email, email_norm, phone_e164, brand_name, website, website_domain, instagram,
          brand_stage, has_formula, has_packaging, expected_volume, timeline, budget_signal, region,
          origin, channel, source, medium, campaign, first_touch, last_touch, anonymous_id,
          status, tier, fit_score, engagement_score, total_score, dedupe_key, marketing_consent, is_test
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21::jsonb, $22::jsonb, $23,
          $24, $25, $26, $27, $28, $29, $30, $31
        ) RETURNING id`,
        [
          input.name.trim(),
          input.email.trim(),
          emailNorm,
          phoneE164,
          input.brandName?.trim() || null,
          input.website?.trim() || null,
          websiteDomain,
          igHandle,
          input.brandStage || null,
          Boolean(input.hasFormula),
          Boolean(input.hasPackaging),
          input.expectedVolume || null,
          input.timeline || null,
          input.budgetSignal || null,
          input.region || null,
          input.origin || 'inbound',
          input.channel || 'web_form',
          input.source || null,
          input.medium || null,
          input.campaign || null,
          JSON.stringify(input.firstTouch || {}),
          JSON.stringify(input.lastTouch || {}),
          input.anonymousId || null,
          status,
          tier,
          initialScore.fitScore,
          initialScore.engagementScore,
          totalScore,
          dedupeKey,
          Boolean(input.consentMarketing),
          Boolean(input.isTest),
        ]
      );
      leadId = inserted.rows[0].id;

      // Record initial stage_history ('lead')
      await client.query(
        `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, 'lead', 'system')`,
        [leadId]
      );

      // Fuzzy near-duplicate check via pg_trgm on brand_name -> send to review_queue
      if (input.brandName && input.brandName.trim().length >= 3) {
        const fuzzy = await client.query<{ id: string; sim: number }>(
          `SELECT id, similarity(brand_name, $1) AS sim
           FROM leads
           WHERE id <> $2
             AND deleted_at IS NULL
             AND brand_name IS NOT NULL
             AND similarity(brand_name, $1) >= 0.55
           ORDER BY sim DESC
           LIMIT 1`,
          [input.brandName.trim(), leadId]
        );
        if (fuzzy.rows.length > 0) {
          nearMatchQueued = true;
          await client.query(
            `INSERT INTO review_queue (lead_id, matched_lead_id, similarity)
             VALUES ($1, $2, $3)`,
            [leadId, fuzzy.rows[0].id, fuzzy.rows[0].sim]
          );
        }
      }
    }

    // 3. Insert submission row
    const subInsert = await client.query<{ id: string }>(
      `INSERT INTO submissions (
        lead_id, idempotency_key, services, message,
        consent_contact, consent_marketing, consent_text_version, ip_hash
      ) VALUES ($1, $2, $3::text[], $4, $5, $6, $7, $8)
      RETURNING id`,
      [
        leadId,
        input.idempotencyKey,
        input.services,
        input.message || null,
        input.consentContact,
        Boolean(input.consentMarketing),
        input.consentTextVersion,
        ipHash,
      ]
    );

    // 4. Write ingest_log row (system-of-record durability even if Redis is offline)
    const logInsert = await client.query<{ id: string }>(
      `INSERT INTO ingest_log (source, payload, status)
       VALUES ($1, $2::jsonb, 'pending')
       RETURNING id`,
      [
        input.channel || 'web_form',
        JSON.stringify({
          leadId,
          submissionId: subInsert.rows[0].id,
          suspectReasons,
          deduplicated,
        }),
      ]
    );

    return {
      leadId,
      submissionId: subInsert.rows[0].id,
      deduplicated,
      idempotentReplay: false,
      status,
      tier,
      totalScore,
      nearMatchQueued,
      ingestLogId: logInsert.rows[0].id,
    };
  });

  if (result.idempotentReplay) {
    return {
      leadId: result.leadId,
      submissionId: result.submissionId,
      deduplicated: result.deduplicated,
      idempotentReplay: true,
      status: result.status,
      tier: result.tier,
      totalScore: result.totalScore,
      queued: false,
      fallbackToPostgres: false,
      nearMatchQueued: false,
    };
  }

  // Enqueue asynchronous worker pipeline (non-blocking fallback to Postgres ingest_log if Redis is down)
  const queueRes = await enqueueLeadPipeline(result.leadId, result.ingestLogId, result.deduplicated);

  return {
    leadId: result.leadId,
    submissionId: result.submissionId,
    deduplicated: result.deduplicated,
    idempotentReplay: false,
    status: result.status,
    tier: result.tier,
    totalScore: result.totalScore,
    queued: queueRes.queued,
    fallbackToPostgres: queueRes.fallbackToPostgres,
    nearMatchQueued: result.nearMatchQueued,
  };
}

/** Records stage transition safely */
export async function recordStageTransition(
  leadId: string,
  stage: string,
  changedBy: 'system' | 'human' | 'webhook',
  leadStatusUpdate?: string,
  skipIfStageExists = false
) {
  let shouldInsert = true;
  if (skipIfStageExists) {
    const existing = await query(
      `SELECT 1 FROM stage_history WHERE lead_id = $1 AND stage = $2 LIMIT 1`,
      [leadId, stage]
    );
    shouldInsert = existing.rows.length === 0;
  }
  if (shouldInsert) {
    await query(
      `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, $2, $3)`,
      [leadId, stage, changedBy]
    );
  }
  if (leadStatusUpdate) {
    await query(`UPDATE leads SET status = $2, updated_at = now() WHERE id = $1`, [
      leadId,
      leadStatusUpdate,
    ]);
  }
}
