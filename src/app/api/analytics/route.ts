import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { requireAdminAuth } from '@/lib/admin-auth';
import { evaluateQualification, FitLabel } from '@/lib/llm/eval';

export async function GET(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  const includeTest = req.nextUrl.searchParams.get('includeTest') === 'true';

  try {
    const [
      funnelRes,
      responseTimeRes,
      visitorRes,
      enrichmentRes,
      inboundOutboundRes,
      sourceRes,
      evalRows,
      jobAuditRes,
      dlqRes,
      sessionsByDayRes,
      cohortsRes,
      creditsPerQualifiedRes,
      attributionRes,
      lostReasonsRes,
      sampleRatesRes,
      outboundVariantRes,
    ] = await Promise.all([
      query(
        `WITH lead_max AS (
           SELECT sh.lead_id, MAX(o.ord) AS max_ord
           FROM stage_history sh
           JOIN stage_order o USING (stage)
           JOIN leads l ON l.id = sh.lead_id
           WHERE l.deleted_at IS NULL AND ($1::boolean = true OR l.is_test = false)
           GROUP BY sh.lead_id
         )
         SELECT o.stage, o.ord,
           COUNT(*) FILTER (WHERE lm.max_ord >= o.ord)::int AS reached,
           (SELECT COUNT(*)::int FROM lead_max) AS total_n
         FROM stage_order o
         LEFT JOIN lead_max lm ON true
         GROUP BY o.stage, o.ord
         ORDER BY o.ord`,
        [includeTest]
      ),
      query(
        `SELECT tier,
           ROUND(EXTRACT(EPOCH FROM percentile_cont(0.5) WITHIN GROUP (ORDER BY contacted_at - created_at)) / 60.0, 1) AS median_minutes,
           COUNT(*)::int AS n
         FROM leads
         WHERE deleted_at IS NULL AND contacted_at IS NOT NULL
           AND ($1::boolean = true OR is_test = false)
         GROUP BY tier`,
        [includeTest]
      ),
      query(
        `WITH non_bot AS (
           SELECT DISTINCT anonymous_id FROM sessions WHERE is_bot = false
         ),
         real_leads AS (
           SELECT DISTINCT id, anonymous_id FROM leads
           WHERE deleted_at IS NULL AND anonymous_id IS NOT NULL
             AND ($1::boolean = true OR is_test = false)
         )
         SELECT
           (SELECT COUNT(*)::int FROM non_bot) AS visitors_n,
           (SELECT COUNT(*)::int FROM real_leads) AS leads_n`,
        [includeTest]
      ),
      query(
        `SELECT e.provider, e.waterfall_step,
           COUNT(*)::int AS attempts_n,
           COUNT(*) FILTER (WHERE e.hit = true)::int AS hits_n,
           COALESCE(SUM(e.credits_used), 0)::float AS total_credits
         FROM enrichment e
         LEFT JOIN leads l ON e.subject_type = 'lead' AND l.id = e.subject_id
         LEFT JOIN outbound_targets ot ON e.subject_type = 'target' AND ot.id = e.subject_id
         WHERE ($1::boolean = true OR (
           (e.subject_type = 'lead' AND l.id IS NOT NULL AND l.deleted_at IS NULL AND l.is_test = false)
           OR (e.subject_type = 'target' AND ot.id IS NOT NULL AND ot.is_test = false)
         ))
         GROUP BY e.provider, e.waterfall_step
         ORDER BY e.waterfall_step`,
        [includeTest]
      ),
      query(
        `SELECT l.origin,
           COUNT(DISTINCT l.id)::int AS leads_n,
           COUNT(DISTINCT l.id) FILTER (WHERE l.status IN ('consultation_booked', 'sample_or_quote_sent', 'won'))::int AS meetings_n,
           COUNT(DISTINCT l.id) FILTER (WHERE l.status = 'won')::int AS won_n,
           COALESCE(SUM(cl.units), 0)::float AS credits_used
         FROM leads l
         LEFT JOIN cost_ledger cl ON cl.subject_id = l.id
         WHERE l.deleted_at IS NULL AND ($1::boolean = true OR l.is_test = false)
         GROUP BY l.origin`,
        [includeTest]
      ),
      query(
        `SELECT COALESCE(source, 'direct') AS source,
           COUNT(*)::int AS leads_n,
           COUNT(*) FILTER (WHERE status IN ('qualified', 'consultation_booked', 'sample_or_quote_sent', 'won'))::int AS qualified_n
         FROM leads
         WHERE deleted_at IS NULL AND ($1::boolean = true OR is_test = false)
         GROUP BY 1
         ORDER BY leads_n DESC
         LIMIT 12`,
        [includeTest]
      ),
      query<{ human_label: FitLabel; model_label: FitLabel }>(
        `SELECT human_label, output->>'icp_fit' AS model_label
         FROM qualification
         WHERE human_label IS NOT NULL AND label_set = 'heldout'`
      ),
      query(
        `SELECT queue, status, COUNT(*)::int AS count
         FROM job_audit
         GROUP BY queue, status
         ORDER BY queue, status`
      ),
      query(`SELECT COUNT(*)::int AS unresolved FROM dead_letters WHERE resolved = false`),
      query(
        `SELECT to_char(date_trunc('day', first_seen AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS day_ist,
           COUNT(*) FILTER (WHERE is_bot = false)::int AS human_sessions_n,
           COUNT(*) FILTER (WHERE is_bot = true)::int AS bot_sessions_n
         FROM sessions
         WHERE ($1::boolean = true OR anonymous_id NOT LIKE 'test-anon-%')
         GROUP BY 1
         ORDER BY 1 DESC
         LIMIT 14`,
        [includeTest]
      ),
      query(
        `WITH lead_max AS (
           SELECT
             l.id,
             to_char(date_trunc('week', l.created_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS cohort_week_ist,
             COALESCE(MAX(o.ord), 2) AS max_ord
           FROM leads l
           LEFT JOIN stage_history sh ON sh.lead_id = l.id
           LEFT JOIN stage_order o ON o.stage = sh.stage
           WHERE l.deleted_at IS NULL AND ($1::boolean = true OR l.is_test = false)
           GROUP BY l.id, 2
         )
         SELECT
           cohort_week_ist,
           COUNT(*)::int AS cohort_n,
           COUNT(*) FILTER (WHERE max_ord >= 3)::int AS reached_qualified,
           COUNT(*) FILTER (WHERE max_ord >= 4)::int AS reached_booked,
           COUNT(*) FILTER (WHERE max_ord >= 5)::int AS reached_sample,
           COUNT(*) FILTER (WHERE max_ord >= 6)::int AS reached_won
         FROM lead_max
         GROUP BY cohort_week_ist
         ORDER BY cohort_week_ist DESC
         LIMIT 12`,
        [includeTest]
      ),
      query(
        `WITH qualified_leads AS (
           SELECT DISTINCT l.id
           FROM leads l
           JOIN stage_history sh ON sh.lead_id = l.id
           WHERE l.deleted_at IS NULL AND sh.stage = 'qualified'
             AND ($1::boolean = true OR l.is_test = false)
         )
         SELECT
           COUNT(DISTINCT ql.id)::int AS qualified_leads_n,
           COALESCE(SUM(cl.units), 0)::float AS total_credits,
           COALESCE(ROUND(COALESCE(SUM(cl.units), 0) / NULLIF(COUNT(DISTINCT ql.id), 0), 2), 0)::float AS credits_per_qualified_lead
         FROM qualified_leads ql
         LEFT JOIN cost_ledger cl ON cl.subject_id = ql.id`,
        [includeTest]
      ),
      query(
        `SELECT 'first_touch' AS model,
           COALESCE(first_touch->>'utm_source', source, 'direct') AS channel_source,
           COUNT(*)::int AS leads_n,
           COUNT(*) FILTER (WHERE status = 'won')::int AS won_n
         FROM leads
         WHERE deleted_at IS NULL AND ($1::boolean = true OR is_test = false)
         GROUP BY 2
         UNION ALL
         SELECT 'last_touch' AS model,
           COALESCE(last_touch->>'utm_source', source, 'direct') AS channel_source,
           COUNT(*)::int AS leads_n,
           COUNT(*) FILTER (WHERE status = 'won')::int AS won_n
         FROM leads
         WHERE deleted_at IS NULL AND ($1::boolean = true OR is_test = false)
         GROUP BY 2
         ORDER BY model, leads_n DESC`,
        [includeTest]
      ),
      query(
        `SELECT
           COALESCE(s.services[1], 'unspecified') AS primary_service,
           COALESCE(l.source, 'direct') AS source,
           COALESCE(l.lost_reason, 'unspecified') AS lost_reason,
           COUNT(*)::int AS n
         FROM leads l
         LEFT JOIN LATERAL (
           SELECT services FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at ASC LIMIT 1
         ) s ON true
         WHERE l.deleted_at IS NULL AND l.status = 'lost'
           AND ($1::boolean = true OR l.is_test = false)
         GROUP BY 1, 2, 3
         ORDER BY n DESC
         LIMIT 20`,
        [includeTest]
      ),
      query(
        `SELECT
           COALESCE(l.first_touch->>'utm_source', l.source, 'direct') AS first_touch_source,
           COUNT(DISTINCT l.id)::int AS leads_n,
           COUNT(DISTINCT e_req.lead_id)::int AS sample_requested_n,
           COUNT(DISTINCT CASE WHEN l.status IN ('sample_or_quote_sent', 'won') THEN l.id END)::int AS sample_sent_n
         FROM leads l
         LEFT JOIN events e_req ON e_req.lead_id = l.id AND e_req.type = 'sample_requested'
         WHERE l.deleted_at IS NULL AND ($1::boolean = true OR l.is_test = false)
         GROUP BY 1
         ORDER BY leads_n DESC
         LIMIT 12`,
        [includeTest]
      ),
      query(
        `SELECT
           COALESCE(ot.variant, 'unassigned') AS variant,
           COUNT(*) FILTER (WHERE ot.status IN ('contacted', 'replied'))::int AS contacted_n,
           COUNT(*) FILTER (WHERE ot.status = 'replied')::int AS replied_n,
           COUNT(*) FILTER (WHERE ot.status = 'suppressed')::int AS suppressed_n,
           COUNT(DISTINCT CASE WHEN l.status IN ('consultation_booked', 'sample_or_quote_sent', 'won') THEN l.id END)::int AS meetings_n
         FROM outbound_targets ot
         LEFT JOIN leads l ON l.id = ot.lead_id AND l.deleted_at IS NULL
         WHERE ($1::boolean = true OR ot.is_test = false)
         GROUP BY 1`,
        [includeTest]
      ),
    ]);

    const llmEval = evaluateQualification(
      evalRows.rows.map((r) => ({
        humanLabel: r.human_label,
        modelLabel: r.model_label,
      }))
    );

    return NextResponse.json({
      includeTest,
      funnel: funnelRes.rows,
      responseTimeByTier: responseTimeRes.rows,
      visitorToLead: visitorRes.rows[0] || { visitors_n: 0, leads_n: 0 },
      enrichmentByProvider: enrichmentRes.rows,
      inboundVsOutbound: inboundOutboundRes.rows,
      sourcePerformance: sourceRes.rows,
      llmEval,
      jobAudit: jobAuditRes.rows,
      unresolvedDlq: dlqRes.rows[0]?.unresolved ?? 0,
      sessionsByDay: sessionsByDayRes.rows,
      cohorts: cohortsRes.rows,
      creditsPerQualified: creditsPerQualifiedRes.rows[0] || {
        qualified_leads_n: 0,
        total_credits: 0,
        credits_per_qualified_lead: 0,
      },
      attributionComparison: attributionRes.rows,
      lostReasons: lostReasonsRes.rows,
      sampleRatesBySource: sampleRatesRes.rows,
      outboundVariants: outboundVariantRes.rows,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Analytics query error' },
      { status: 500 }
    );
  }
}
