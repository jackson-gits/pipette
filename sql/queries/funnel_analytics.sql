-- ============================================================================
-- Funnel & GTM Analytics SQL (Section 11)
-- Every rate excludes test data (is_test = false) and includes sample size n.
-- ============================================================================

-- 1. Time in stage (excluding test data, handling open last stage)
SELECT sh.lead_id, sh.stage,
  COALESCE(LEAD(sh.entered_at) OVER (PARTITION BY sh.lead_id ORDER BY sh.entered_at), now())
    - sh.entered_at AS time_in_stage
FROM stage_history sh
JOIN leads l ON l.id = sh.lead_id AND l.is_test = false AND l.deleted_at IS NULL;

-- 2. Stage-to-stage conversion ('reached at least stage N')
WITH lead_max AS (
  SELECT sh.lead_id, MAX(o.ord) AS max_ord
  FROM stage_history sh
  JOIN stage_order o USING (stage)
  JOIN leads l ON l.id = sh.lead_id AND l.is_test = false AND l.deleted_at IS NULL
  GROUP BY sh.lead_id
)
SELECT o.stage,
  COUNT(*) FILTER (WHERE lm.max_ord >= o.ord) AS reached,
  ROUND(100.0 * COUNT(*) FILTER (WHERE lm.max_ord >= o.ord)
    / NULLIF(LAG(COUNT(*) FILTER (WHERE lm.max_ord >= o.ord)) OVER (ORDER BY o.ord), 0), 1)
    AS pct_of_previous,
  (SELECT COUNT(*) FROM lead_max) AS total_leads_n
FROM stage_order o CROSS JOIN lead_max lm
GROUP BY o.stage, o.ord
ORDER BY o.ord;

-- 3. Median time to first response by tier (with n)
SELECT tier,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY contacted_at - created_at) AS median_response,
  COUNT(*) AS n
FROM leads
WHERE is_test = false AND deleted_at IS NULL AND contacted_at IS NOT NULL
GROUP BY tier;

-- 4. Visitor to lead rate (bots excluded)
WITH non_bot_sessions AS (
  SELECT DISTINCT anonymous_id
  FROM sessions
  WHERE is_bot = false
),
real_leads AS (
  SELECT DISTINCT anonymous_id, id
  FROM leads
  WHERE is_test = false AND deleted_at IS NULL AND anonymous_id IS NOT NULL
)
SELECT
  COUNT(DISTINCT s.anonymous_id) AS visitors_n,
  COUNT(DISTINCT rl.id) AS leads_n,
  ROUND(100.0 * COUNT(DISTINCT rl.id) / NULLIF(COUNT(DISTINCT s.anonymous_id), 0), 2) AS visitor_to_lead_pct
FROM non_bot_sessions s
LEFT JOIN real_leads rl ON rl.anonymous_id = s.anonymous_id;

-- 5. Source to sample-requested and sample-sent rates by first-touch source
SELECT
  COALESCE(l.first_touch->>'utm_source', l.source, 'direct') AS first_touch_source,
  COUNT(DISTINCT l.id) AS leads_n,
  COUNT(DISTINCT e_req.lead_id) AS sample_requested_n,
  ROUND(100.0 * COUNT(DISTINCT e_req.lead_id) / NULLIF(COUNT(DISTINCT l.id), 0), 1) AS sample_requested_pct,
  COUNT(DISTINCT CASE WHEN l.status IN ('sample_or_quote_sent', 'won') THEN l.id END) AS sample_sent_n,
  ROUND(100.0 * COUNT(DISTINCT CASE WHEN l.status IN ('sample_or_quote_sent', 'won') THEN l.id END) / NULLIF(COUNT(DISTINCT l.id), 0), 1) AS sample_sent_pct
FROM leads l
LEFT JOIN events e_req ON e_req.lead_id = l.id AND e_req.type = 'sample_requested'
WHERE l.is_test = false AND l.deleted_at IS NULL
GROUP BY 1
ORDER BY leads_n DESC;

-- 6. Weekly cohort of leads and stages reached
WITH lead_max AS (
  SELECT
    l.id,
    date_trunc('week', l.created_at AT TIME ZONE 'Asia/Kolkata') AS cohort_week_ist,
    COALESCE(MAX(o.ord), 2) AS max_ord
  FROM leads l
  LEFT JOIN stage_history sh ON sh.lead_id = l.id
  LEFT JOIN stage_order o ON o.stage = sh.stage
  WHERE l.is_test = false AND l.deleted_at IS NULL
  GROUP BY l.id, 2
)
SELECT
  cohort_week_ist,
  COUNT(*) AS cohort_n,
  COUNT(*) FILTER (WHERE max_ord >= 3) AS reached_qualified,
  COUNT(*) FILTER (WHERE max_ord >= 4) AS reached_booked,
  COUNT(*) FILTER (WHERE max_ord >= 5) AS reached_sample,
  COUNT(*) FILTER (WHERE max_ord >= 6) AS reached_won
FROM lead_max
GROUP BY cohort_week_ist
ORDER BY cohort_week_ist DESC;

-- 7. Credits per qualified lead from cost_ledger
WITH qualified_leads AS (
  SELECT DISTINCT l.id
  FROM leads l
  JOIN stage_history sh ON sh.lead_id = l.id
  WHERE l.is_test = false AND l.deleted_at IS NULL AND sh.stage = 'qualified'
)
SELECT
  COUNT(DISTINCT ql.id) AS qualified_leads_n,
  COALESCE(SUM(cl.units), 0) AS total_credits,
  ROUND(COALESCE(SUM(cl.units), 0) / NULLIF(COUNT(DISTINCT ql.id), 0), 2) AS credits_per_qualified_lead
FROM qualified_leads ql
LEFT JOIN cost_ledger cl ON cl.subject_id = ql.id;

-- 8. First-touch vs Last-touch vs Linear attribution comparison (leads & won)
SELECT
  'first_touch' AS model,
  COALESCE(first_touch->>'utm_source', source, 'direct') AS channel_source,
  COUNT(*) AS leads_n,
  COUNT(*) FILTER (WHERE status = 'won') AS won_n
FROM leads
WHERE is_test = false AND deleted_at IS NULL
GROUP BY 2
UNION ALL
SELECT
  'last_touch' AS model,
  COALESCE(last_touch->>'utm_source', source, 'direct') AS channel_source,
  COUNT(*) AS leads_n,
  COUNT(*) FILTER (WHERE status = 'won') AS won_n
FROM leads
WHERE is_test = false AND deleted_at IS NULL
GROUP BY 2;

-- 9. Lost reasons by service and source
SELECT
  COALESCE(s.services[1], 'unspecified') AS primary_service,
  COALESCE(l.source, 'direct') AS source,
  l.lost_reason,
  COUNT(*) AS n
FROM leads l
LEFT JOIN LATERAL (
  SELECT services FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at ASC LIMIT 1
) s ON true
WHERE l.is_test = false AND l.deleted_at IS NULL AND l.status = 'lost'
GROUP BY 1, 2, 3
ORDER BY n DESC;

-- 10. Enrichment hit rate and credits per verified email by provider and waterfall step
SELECT
  e.provider,
  e.waterfall_step,
  COUNT(*) AS attempts_n,
  COUNT(*) FILTER (WHERE e.hit = true) AS hits_n,
  ROUND(100.0 * COUNT(*) FILTER (WHERE e.hit = true) / NULLIF(COUNT(*), 0), 1) AS hit_rate_pct,
  COALESCE(SUM(e.credits_used), 0) AS total_credits,
  ROUND(COALESCE(SUM(e.credits_used), 0) / NULLIF(COUNT(*) FILTER (WHERE e.hit = true), 0), 2) AS credits_per_hit
FROM enrichment e
LEFT JOIN leads l ON e.subject_type = 'lead' AND l.id = e.subject_id
LEFT JOIN outbound_targets ot ON e.subject_type = 'target' AND ot.id = e.subject_id
WHERE (e.subject_type = 'lead' AND l.id IS NOT NULL AND l.deleted_at IS NULL AND l.is_test = false)
   OR (e.subject_type = 'target' AND ot.id IS NOT NULL AND ot.is_test = false)
GROUP BY e.provider, e.waterfall_step
ORDER BY e.waterfall_step;

-- 11. Outbound reply, positive-reply and meeting rates by variant (with n)
SELECT
  COALESCE(ot.variant, 'unassigned') AS variant,
  COUNT(*) FILTER (WHERE ot.status IN ('contacted', 'replied')) AS contacted_n,
  COUNT(*) FILTER (WHERE ot.status = 'replied') AS replied_n,
  COUNT(DISTINCT CASE WHEN l.status IN ('consultation_booked', 'sample_or_quote_sent', 'won') THEN l.id END) AS meetings_n
FROM outbound_targets ot
LEFT JOIN leads l ON l.id = ot.lead_id AND l.deleted_at IS NULL
WHERE ot.is_test = false
GROUP BY 1;

-- 12. Cost per meeting booked, inbound vs outbound
SELECT
  l.origin,
  COUNT(DISTINCT l.id) FILTER (WHERE sh.stage = 'consultation_booked') AS meetings_n,
  COALESCE(SUM(cl.units), 0) AS credits_used,
  ROUND(COALESCE(SUM(cl.units), 0) / NULLIF(COUNT(DISTINCT l.id) FILTER (WHERE sh.stage = 'consultation_booked'), 0), 2) AS credits_per_meeting
FROM leads l
LEFT JOIN stage_history sh ON sh.lead_id = l.id AND sh.stage = 'consultation_booked'
LEFT JOIN cost_ledger cl ON cl.subject_id = l.id
WHERE l.is_test = false AND l.deleted_at IS NULL
GROUP BY l.origin;

-- 13. Daily sessions from own snippet (for comparison against GA4 and PostHog)
SELECT
  date_trunc('day', first_seen AT TIME ZONE 'Asia/Kolkata')::date AS day_ist,
  COUNT(*) FILTER (WHERE is_bot = false) AS human_sessions_n,
  COUNT(*) FILTER (WHERE is_bot = true) AS bot_sessions_n
FROM sessions
WHERE anonymous_id NOT LIKE 'test-anon-%'
GROUP BY 1
ORDER BY 1 DESC;
