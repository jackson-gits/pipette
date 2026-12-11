import '../scripts/load-env';
import { Job, UnrecoverableError, Worker } from 'bullmq';
import { query } from '../src/db/client';
import { BUSINESS_CONFIG, ServiceId } from '../src/config/business';
import { getRedisConnectionOptions } from '../src/lib/queue/connection';
import { getBackoffDelayMs, QUEUE_NAMES, QueueName } from '../src/lib/queue/queues';
import { enqueuePipelineStep, PipelineJobPayload } from '../src/lib/queue/enqueue';
import { runEnrichmentWaterfall } from '../src/lib/enrichment/waterfall';
import { qualifyLeadWithLLM } from '../src/lib/llm/client';
import { calculateLeadScore, EngagementEventInput, SignalInput, Tier } from '../src/lib/scoring';
import { buildAutoReplyBody, decideLeadRoute } from '../src/lib/routing';
import { sendEmailViaBrevo } from '../src/lib/integrations/brevo';
import {
  sendDeadLetterTelegramAlert,
  sendHotLeadTelegramAlert,
  sendSlaReminderTelegram,
  sendTelegramMessage,
} from '../src/lib/integrations/telegram';
import {
  fetchHubSpotContactsByIds,
  HubSpotValidationError,
  resolveHubSpotContactStatusUpdate,
  syncLeadToHubSpot,
} from '../src/lib/integrations/hubspot';
import { isBusinessHoursIST } from '../src/lib/time';
import { recordStageTransition } from '../src/lib/ingest-service';
import { captureException, recordWorkerHeartbeat } from '../src/lib/monitoring';

async function auditJob(jobId: string, queue: string, leadId: string | undefined, status: string, attempts: number, err?: string) {
  await query(
    `INSERT INTO job_audit (job_id, queue, lead_id, status, attempts, last_error, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())`,
    [jobId, queue, leadId || null, status, attempts, err || null]
  ).catch(() => {});
}

async function handleEnrich(job: Job<PipelineJobPayload>) {
  const { leadId, ingestLogId, deduplicated } = job.data;
  const leadRes = await query<{
    id: string;
    email: string;
    website: string | null;
    website_domain: string | null;
    instagram: string | null;
    brand_name: string | null;
    status: string;
  }>(`SELECT id, email, website, website_domain, instagram, brand_name, status FROM leads WHERE id = $1`, [leadId]);

  if (leadRes.rows.length === 0) return;
  const lead = leadRes.rows[0];
  const passesCheapFilter = lead.status !== 'review' && !deduplicated;

  const result = await runEnrichmentWaterfall(
    {
      subjectId: lead.id,
      subjectType: 'lead',
      email: lead.email,
      website: lead.website,
      websiteDomain: lead.website_domain,
      instagram: lead.instagram,
      brandName: lead.brand_name,
    },
    { passesCheapFilter }
  );

  for (const step of result.steps) {
    await query(
      `INSERT INTO enrichment (subject_type, subject_id, provider, waterfall_step, hit, raw, credits_used)
       VALUES ('lead', $1, $2, $3, $4, $5::jsonb, $6)`,
      [lead.id, step.provider, step.waterfallStep, step.hit, JSON.stringify(step.raw), step.creditsUsed]
    );
    if (step.creditsUsed > 0) {
      await query(
        `INSERT INTO cost_ledger (subject_id, item, units, cost) VALUES ($1, $2, $3, 0)`,
        [lead.id, `enrichment:${step.provider}`, step.creditsUsed]
      );
    }
  }

  if (ingestLogId) {
    await query(`UPDATE ingest_log SET status = 'processed' WHERE id = $1`, [ingestLogId]);
  }

  await enqueuePipelineStep(
    QUEUE_NAMES.QUALIFY,
    { leadId, deduplicated, ingestLogId },
    `from-enrich-${job.id}`
  );
}

async function handleQualify(job: Job<PipelineJobPayload>) {
  const { leadId } = job.data;
  const res = await query<{
    id: string;
    brand_name: string | null;
    brand_stage: string | null;
    has_formula: boolean;
    has_packaging: boolean;
    expected_volume: string | null;
    timeline: string | null;
    budget_signal: string | null;
    region: string | null;
    services: string[] | null;
    message: string | null;
    raw_enrichment: Record<string, unknown> | null;
  }>(
    `SELECT l.id, l.brand_name, l.brand_stage, l.has_formula, l.has_packaging,
            l.expected_volume, l.timeline, l.budget_signal, l.region,
            s.services, s.message,
            e.raw AS raw_enrichment
     FROM leads l
     LEFT JOIN LATERAL (
       SELECT services, message FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at DESC LIMIT 1
     ) s ON true
     LEFT JOIN LATERAL (
       SELECT raw FROM enrichment enr WHERE enr.subject_id = l.id AND enr.provider = 'own_checks' ORDER BY enr.created_at DESC LIMIT 1
     ) e ON true
     WHERE l.id = $1`,
    [leadId]
  );

  if (res.rows.length === 0) return;
  const row = res.rows[0];
  const websiteReachable = Boolean(row.raw_enrichment?.websiteReachable);

  const qual = await qualifyLeadWithLLM(
    {
      brandName: row.brand_name,
      brandStage: row.brand_stage,
      services: row.services || [],
      hasFormula: row.has_formula,
      hasPackaging: row.has_packaging,
      expectedVolume: row.expected_volume,
      timeline: row.timeline,
      budgetSignal: row.budget_signal,
      region: row.region,
      message: row.message,
      enrichedWebsiteSummary:
        typeof row.raw_enrichment?.websiteTitle === 'string'
          ? row.raw_enrichment.websiteTitle
          : null,
    },
    { websiteReachable }
  );

  await query(
    `INSERT INTO qualification (lead_id, model, prompt_version, output, latency_ms)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [leadId, qual.model, qual.promptVersion, JSON.stringify(qual.output), qual.latencyMs]
  );

  if (qual.needsManualReview) {
    await query(`UPDATE leads SET status = 'review', updated_at = now() WHERE id = $1 AND status = 'new'`, [
      leadId,
    ]);
  }

  await enqueuePipelineStep(
    QUEUE_NAMES.SCORE,
    { leadId, deduplicated: job.data.deduplicated, ingestLogId: job.data.ingestLogId },
    `from-qualify-${job.id}`
  );
}

async function handleScore(job: Job<PipelineJobPayload>) {
  const { leadId } = job.data;
  const leadRes = await query<{
    id: string;
    email_norm: string;
    website_domain: string | null;
    instagram: string | null;
    brand_stage: 'idea' | 'pre-launch' | 'live' | null;
    expected_volume: string | null;
    timeline: string | null;
    budget_signal: string | null;
    region: string | null;
    tier: Tier;
    services: ServiceId[] | null;
    llm_output: { icp_fit?: 'high' | 'medium' | 'low'; wants_custom_formula?: boolean } | null;
    website_reachable: boolean | null;
  }>(
    `SELECT l.id, l.email_norm, l.website_domain, l.instagram, l.brand_stage, l.expected_volume,
            l.timeline, l.budget_signal, l.region, l.tier,
            s.services,
            q.output AS llm_output,
            (e.raw->>'websiteReachable')::boolean AS website_reachable
     FROM leads l
     LEFT JOIN LATERAL (
       SELECT services FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at DESC LIMIT 1
     ) s ON true
     LEFT JOIN LATERAL (
       SELECT output FROM qualification qual WHERE qual.lead_id = l.id ORDER BY qual.created_at DESC LIMIT 1
     ) q ON true
     LEFT JOIN LATERAL (
       SELECT raw FROM enrichment enr WHERE enr.subject_id = l.id AND enr.provider = 'own_checks' ORDER BY enr.created_at DESC LIMIT 1
     ) e ON true
     WHERE l.id = $1`,
    [leadId]
  );

  if (leadRes.rows.length === 0) return;
  const lead = leadRes.rows[0];

  const [signalsRes, eventsRes, suppressedRes] = await Promise.all([
    query<{ type: SignalInput['type']; detected_at: Date; expires_at: Date }>(
      `SELECT type, detected_at, expires_at FROM signals WHERE subject_type = 'lead' AND subject_id = $1`,
      [leadId]
    ),
    query<{ type: string; occurred_at: Date }>(
      `SELECT type, occurred_at FROM events
       WHERE lead_id = $1 AND type IN ('email_opened', 'link_clicked', 'services_revisit', 'reply', 'calcom_booked')`,
      [leadId]
    ),
    query(
      `SELECT reason FROM suppression_list WHERE email_or_domain = $1 OR email_or_domain = $2 LIMIT 1`,
      [lead.email_norm, lead.website_domain || '']
    ),
  ]);

  const breakdown = calculateLeadScore({
    services: (lead.services || []) as ServiceId[],
    brandStage: lead.brand_stage,
    expectedVolume: lead.expected_volume,
    timeline: lead.timeline,
    budgetSignal: lead.budget_signal,
    websiteOrInstagramReachable: Boolean(lead.website_reachable || lead.instagram),
    region: lead.region,
    wantsCustomFormula: Boolean(lead.llm_output?.wants_custom_formula),
    llmAdvisoryFit: lead.llm_output?.icp_fit ?? null,
    previousTier: lead.tier,
    unsubscribedOrHardBounce: suppressedRes.rows.length > 0,
    signals: signalsRes.rows.map((s) => ({
      type: s.type,
      detectedAt: new Date(s.detected_at),
      expiresAt: new Date(s.expires_at),
    })),
    engagementEvents: eventsRes.rows.map((e) => ({
      type: e.type as EngagementEventInput['type'],
      occurredAt: new Date(e.occurred_at),
    })),
  });

  await query(
    `UPDATE leads
     SET fit_score = $2, engagement_score = $3, total_score = $4, tier = $5, updated_at = now()
     WHERE id = $1`,
    [leadId, breakdown.fitScore, breakdown.engagementScore, breakdown.totalScore, breakdown.tier]
  );

  await enqueuePipelineStep(
    QUEUE_NAMES.NOTIFY,
    { leadId, deduplicated: job.data.deduplicated, ingestLogId: job.data.ingestLogId },
    `from-score-${job.id}`
  );
}

async function handleNotify(job: Job<PipelineJobPayload>) {
  const { leadId } = job.data;
  const res = await query<{
    id: string;
    name: string;
    email: string;
    email_norm: string;
    brand_name: string | null;
    tier: Tier;
    total_score: string;
    status: string;
    marketing_consent: boolean;
    is_existing_client: boolean;
    is_test: boolean;
    hot_alerted_at: Date | null;
    hubspot_id: string | null;
    created_at: Date;
    services: ServiceId[] | null;
    wants_custom: boolean | null;
  }>(
    `SELECT l.*, s.services, (q.output->>'wants_custom_formula')::boolean AS wants_custom
     FROM leads l
     LEFT JOIN LATERAL (
       SELECT services FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at DESC LIMIT 1
     ) s ON true
     LEFT JOIN LATERAL (
       SELECT output FROM qualification qual WHERE qual.lead_id = l.id ORDER BY qual.created_at DESC LIMIT 1
     ) q ON true
     WHERE l.id = $1`,
    [leadId]
  );

  if (res.rows.length === 0) return;
  const lead = res.rows[0];
  if (lead.status === 'review') {
    // Wait for human review on suspect spam, but still sync review status to CRM
    await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId }, `from-notify-review-${job.id}`);
    return;
  }

  const supRes = await query(`SELECT 1 FROM suppression_list WHERE email_or_domain = $1 LIMIT 1`, [
    lead.email_norm,
  ]);
  const suppressed = supRes.rows.length > 0;

  const decision = decideLeadRoute({
    tier: lead.tier,
    services: (lead.services || []) as ServiceId[],
    wantsCustomFormula: Boolean(lead.wants_custom),
    isExistingClient: lead.is_existing_client,
    isDuplicate: Boolean(job.data.deduplicated),
    marketingConsent: lead.marketing_consent,
    suppressed,
    hotAlertedAt: lead.hot_alerted_at,
  });

  if (decision.newStatus && (lead.status === 'new' || decision.newStatus === 'disqualified')) {
    if (decision.newStatus === 'qualified') {
      await recordStageTransition(lead.id, 'qualified', 'system', 'qualified', true);
    } else {
      await query(`UPDATE leads SET status = $2, updated_at = now() WHERE id = $1`, [
        lead.id,
        decision.newStatus,
      ]);
    }
  }

  // Hot Telegram alert (fires once per entry into Hot via hot_alerted_at)
  if (decision.sendTelegramHotAlert && !lead.hot_alerted_at) {
    await sendHotLeadTelegramAlert({
      leadId: lead.id,
      name: lead.name,
      brandName: lead.brand_name,
      services: lead.services || [],
      totalScore: Number(lead.total_score),
      hubspotId: lead.hubspot_id,
      createdAt: new Date(lead.created_at),
    });
    await query(`UPDATE leads SET hot_alerted_at = now() WHERE id = $1`, [lead.id]);
  }

  // Auto-reply email (check not already sent; skip external send for synthetic test leads)
  if (decision.sendAutoReply && decision.autoReplyTemplate && !lead.is_test) {
    const sentBefore = await query(
      `SELECT 1 FROM messages WHERE lead_id = $1 AND template = $2 LIMIT 1`,
      [lead.id, decision.autoReplyTemplate]
    );
    if (sentBefore.rows.length === 0) {
      const mail = buildAutoReplyBody(
        decision.autoReplyTemplate,
        lead.name,
        decision.outsideHoursNote
      );
      await sendEmailViaBrevo({
        toEmail: lead.email,
        toName: lead.name,
        subject: mail.subject,
        textContent: mail.text,
        leadId: lead.id,
        template: decision.autoReplyTemplate,
        includeUnsubscribe: decision.autoReplyTemplate === 'standard_ack',
      });
      await query(
        `INSERT INTO messages (lead_id, channel, template, status) VALUES ($1, 'email', $2, 'sent')`,
        [lead.id, decision.autoReplyTemplate]
      );
    }
  }

  // Sync after status/routing updates so CRM always receives the post-routing status
  await enqueuePipelineStep(QUEUE_NAMES.CRM_SYNC, { leadId }, `from-notify-${job.id}`);
}

async function handleCrmSync(job: Job<PipelineJobPayload>) {
  const { leadId } = job.data;
  const res = await query<{
    id: string;
    email: string;
    name: string;
    brand_name: string | null;
    phone_e164: string | null;
    tier: string;
    fit_score: string;
    engagement_score: string;
    total_score: string;
    status: string;
    origin: string;
    source: string | null;
    is_test: boolean;
  }>(`SELECT * FROM leads WHERE id = $1 AND deleted_at IS NULL`, [leadId]);

  if (res.rows.length === 0) return;
  const l = res.rows[0];
  let synced: { hubspotId: string; sandbox?: boolean };
  try {
    synced = await syncLeadToHubSpot({
      leadId: l.id,
      email: l.email,
      name: l.name,
      brandName: l.brand_name,
      phone: l.phone_e164,
      tier: l.tier,
      fitScore: Number(l.fit_score),
      engagementScore: Number(l.engagement_score),
      totalScore: Number(l.total_score),
      status: l.status,
      origin: l.origin,
      source: l.source,
      isTest: l.is_test,
    });
  } catch (err) {
    if (err instanceof HubSpotValidationError) {
      throw new UnrecoverableError(err.message);
    }
    throw err;
  }

  await query(`UPDATE leads SET hubspot_id = $2, updated_at = now() WHERE id = $1`, [
    l.id,
    synced.hubspotId,
  ]);
}

function createWorker(queueName: QueueName, handler: (job: Job<PipelineJobPayload>) => Promise<void>) {
  const connection = getRedisConnectionOptions();
  const worker = new Worker<PipelineJobPayload>(queueName, handler, {
    connection,
    concurrency: 3,
    settings: {
      backoffStrategy: (attemptsMade: number) => getBackoffDelayMs(attemptsMade),
    },
  });

  worker.on('completed', (job) => {
    auditJob(String(job.id), queueName, job.data?.leadId, 'completed', job.attemptsMade);
  });

  worker.on('failed', async (job, err) => {
    const jobId = String(job?.id || 'unknown');
    const attempts = job?.attemptsMade || 0;
    const maxAttempts = job?.opts?.attempts || 1;
    await auditJob(jobId, queueName, job?.data?.leadId, 'failed', attempts, err.message);

    if (attempts >= maxAttempts || err instanceof UnrecoverableError) {
      await query(
        `INSERT INTO dead_letters (source, payload, error) VALUES ($1, $2::jsonb, $3)`,
        [queueName, JSON.stringify(job?.data || {}), err.message]
      ).catch(() => {});
      if (job?.data?.ingestLogId) {
        await query(
          `UPDATE ingest_log SET status = 'failed', last_error = $2 WHERE id = $1`,
          [job.data.ingestLogId, err.message]
        ).catch(() => {});
      }
      await sendDeadLetterTelegramAlert(queueName, jobId, err.message);
      await captureException(err, { queue: queueName, jobId, leadId: job?.data?.leadId });
    }
  });

  return worker;
}

/**
 * Recovers leads saved to Postgres ingest_log during a Redis outage,
 * plus runs code-side SLA checks (30m reminder, 2h escalation in IST business hours)
 * and 14-day engagement decay recomputation.
 */
async function startBackgroundLoops() {
  await recordWorkerHeartbeat();
  // 1. Postgres ingest_log recovery + worker heartbeat every 30s
  setInterval(async () => {
    await recordWorkerHeartbeat();
    try {
      const pending = await query<{
        id: string;
        payload: { leadId?: string; deduplicated?: boolean };
      }>(
        `SELECT id, payload FROM ingest_log
         WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= now())
         ORDER BY created_at ASC
         LIMIT 20`
      );
      for (const row of pending.rows) {
        if (row.payload?.leadId) {
          await enqueuePipelineStep(
            QUEUE_NAMES.ENRICH,
            {
              leadId: row.payload.leadId,
              ingestLogId: row.id,
              deduplicated: Boolean(row.payload.deduplicated),
            },
            row.id
          );
        }
      }
    } catch {
      // silent retry next tick
    }
  }, 30_000);

  // 2. Code-side SLA & outside-hours queued hot alert checker (independent of n8n!)
  setInterval(async () => {
    try {
      if (!isBusinessHoursIST()) return;

      // Flush hot leads created outside business hours that weren't alerted yet
      const queuedHot = await query<{
        id: string;
        name: string;
        brand_name: string | null;
        total_score: string;
        hubspot_id: string | null;
        created_at: Date;
        services: ServiceId[] | null;
      }>(
        `SELECT l.id, l.name, l.brand_name, l.total_score, l.hubspot_id, l.created_at, s.services
         FROM leads l
         LEFT JOIN LATERAL (
           SELECT services FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at DESC LIMIT 1
         ) s ON true
         WHERE l.tier = 'hot' AND l.hot_alerted_at IS NULL AND l.status <> 'review' AND l.deleted_at IS NULL
         LIMIT 10`
      );
      for (const lead of queuedHot.rows) {
        await sendHotLeadTelegramAlert({
          leadId: lead.id,
          name: lead.name,
          brandName: lead.brand_name,
          services: lead.services || [],
          totalScore: Number(lead.total_score),
          hubspotId: lead.hubspot_id,
          createdAt: new Date(lead.created_at),
        });
        await query(`UPDATE leads SET hot_alerted_at = now() WHERE id = $1`, [lead.id]);
      }

      // 30m reminder & 2h escalation
      const overdue = await query<{
        id: string;
        name: string;
        brand_name: string | null;
        hot_alerted_at: Date;
        sla_reminded_30m_at: Date | null;
        sla_escalated_2h_at: Date | null;
      }>(
        `SELECT id, name, brand_name, hot_alerted_at, sla_reminded_30m_at, sla_escalated_2h_at
         FROM leads
         WHERE tier = 'hot'
           AND contacted_at IS NULL
           AND hot_alerted_at IS NOT NULL
           AND deleted_at IS NULL
           AND is_test = false`
      );
      const nowMs = Date.now();
      for (const l of overdue.rows) {
        const ageMin = (nowMs - new Date(l.hot_alerted_at).getTime()) / 60_000;
        if (ageMin >= 120 && !l.sla_escalated_2h_at) {
          await sendSlaReminderTelegram(l.id, l.name, l.brand_name, '2h');
          await query(`UPDATE leads SET sla_escalated_2h_at = now() WHERE id = $1`, [l.id]);
        } else if (ageMin >= 30 && !l.sla_reminded_30m_at) {
          await sendSlaReminderTelegram(l.id, l.name, l.brand_name, '30m');
          await query(`UPDATE leads SET sla_reminded_30m_at = now() WHERE id = $1`, [l.id]);
        }
      }
    } catch {
      // silent retry next tick
    }
  }, 60_000);

  // 3. Engagement decay refresh every 6 hours
  setInterval(async () => {
    try {
      const active = await query<{ id: string }>(
        `SELECT id FROM leads WHERE deleted_at IS NULL AND engagement_score > 0 LIMIT 200`
      );
      for (const row of active.rows) {
        await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId: row.id }, `decay-${Date.now()}`);
      }
    } catch {
      // ignore
    }
  }, 6 * 60 * 60 * 1000);

  // 4. Cold & disqualified retention cleanup (daily check per Section 13)
  setInterval(async () => {
    try {
      const res = await query<{ id: string }>(
        `UPDATE leads
         SET deleted_at = now(), updated_at = now()
         WHERE deleted_at IS NULL
           AND is_test = false
           AND (tier = 'cold' OR status = 'disqualified')
           AND status NOT IN ('won', 'consultation_booked', 'sample_or_quote_sent')
           AND created_at < now() - ($1::int || ' days')::interval
         RETURNING id`,
        [BUSINESS_CONFIG.coldRetentionDays]
      );
      if (res.rows.length > 0) {
        console.log(`[retention] Soft-deleted ${res.rows.length} expired cold/disqualified lead(s).`);
      }
    } catch {
      // ignore
    }
  }, 24 * 60 * 60 * 1000);

  // 5. HubSpot Service Key polling (HubSpot -> Postgres status back-sync every 60s)
  setInterval(async () => {
    if (!process.env.HUBSPOT_ACCESS_TOKEN) return;
    try {
      const tracked = await query<{
        id: string;
        hubspot_id: string;
        status: string;
        updated_at: Date;
      }>(
        `SELECT id, hubspot_id, status, updated_at
         FROM leads
         WHERE hubspot_id IS NOT NULL
           AND hubspot_id NOT LIKE 'hs_sandbox_%'
           AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT 200`
      );
      if (tracked.rows.length === 0) return;

      const byHubSpotId = new Map(tracked.rows.map((r) => [r.hubspot_id, r]));
      const contacts = await fetchHubSpotContactsByIds(tracked.rows.map((r) => r.hubspot_id));

      for (const c of contacts) {
        const lead = byHubSpotId.get(c.hubspotId);
        if (!lead) continue;

        // Ignore stale snapshots older than Postgres's latest local update (+2s buffer)
        if (c.lastModifiedMs <= new Date(lead.updated_at).getTime() + 2000) {
          continue;
        }

        const update = resolveHubSpotContactStatusUpdate(lead.status, c);
        if (!update) continue;

        const idempotencyKey = `hubspot_poll:${c.hubspotId}:${c.lastModifiedMs}:${update.newStatus}`;
        const evInsert = await query(
          `INSERT INTO events (lead_id, type, payload, idempotency_key)
           VALUES ($1, 'hubspot_poll', $2::jsonb, $3)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [lead.id, JSON.stringify(c), idempotencyKey]
        );
        if (evInsert.rows.length === 0) continue;

        await query(`UPDATE leads SET status = $2, updated_at = now() WHERE id = $1`, [
          lead.id,
          update.newStatus,
        ]);
        if (['qualified', 'consultation_booked', 'sample_or_quote_sent', 'won'].includes(update.newStatus)) {
          await recordStageTransition(lead.id, update.newStatus, 'webhook', undefined, true);
        }
      }
    } catch {
      // silent retry next tick
    }
  }, 60_000);
}

console.log('[worker] Starting Pipette GTM BullMQ workers...');
createWorker(QUEUE_NAMES.ENRICH, handleEnrich);
createWorker(QUEUE_NAMES.QUALIFY, handleQualify);
createWorker(QUEUE_NAMES.SCORE, handleScore);
createWorker(QUEUE_NAMES.NOTIFY, handleNotify);
createWorker(QUEUE_NAMES.CRM_SYNC, handleCrmSync);
startBackgroundLoops();
sendTelegramMessage('Pipette GTM Worker started (critical path online).').catch(() => {});
