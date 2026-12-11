-- Migration 001: Initial Schema for Serum GTM Engineering Capstone
-- All timestamps stored in UTC (TIMESTAMPTZ); display and scheduling converted to IST (Asia/Kolkata).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Schema migration tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Stage ordering lookup (supports skipped stages & backward movement)
CREATE TABLE IF NOT EXISTS stage_order (
  stage TEXT PRIMARY KEY,
  ord INTEGER NOT NULL UNIQUE
);

INSERT INTO stage_order (stage, ord) VALUES
  ('visitor', 1),
  ('lead', 2),
  ('qualified', 3),
  ('consultation_booked', 4),
  ('sample_or_quote_sent', 5),
  ('won', 6)
ON CONFLICT (stage) DO UPDATE SET ord = EXCLUDED.ord;

-- 3. Sessions (first-party server-side tracking, bot-flagged)
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anonymous_id TEXT NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  landing_page TEXT,
  referrer TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  is_bot BOOLEAN NOT NULL DEFAULT false,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_anon ON sessions (anonymous_id);
CREATE INDEX IF NOT EXISTS idx_sessions_first_seen ON sessions (first_seen);

-- 4. Leads (system of record for score, tier, consent, contacted_at, attribution)
CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  email_norm TEXT NOT NULL,
  phone_e164 TEXT,
  brand_name TEXT,
  website TEXT,
  website_domain TEXT,
  instagram TEXT,
  brand_stage TEXT CHECK (brand_stage IN ('idea', 'pre-launch', 'live')),
  has_formula BOOLEAN NOT NULL DEFAULT false,
  has_packaging BOOLEAN NOT NULL DEFAULT false,
  expected_volume TEXT,
  timeline TEXT,
  budget_signal TEXT,
  region TEXT,
  origin TEXT NOT NULL DEFAULT 'inbound' CHECK (origin IN ('inbound', 'outbound', 'referral')),
  channel TEXT NOT NULL DEFAULT 'web_form',
  source TEXT,
  medium TEXT,
  campaign TEXT,
  first_touch JSONB DEFAULT '{}'::jsonb,
  last_touch JSONB DEFAULT '{}'::jsonb,
  anonymous_id TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN (
    'new', 'review', 'qualified', 'consultation_booked',
    'sample_or_quote_sent', 'won', 'disqualified', 'lost', 'existing_client'
  )),
  tier TEXT NOT NULL DEFAULT 'cold' CHECK (tier IN ('hot', 'warm', 'cold')),
  fit_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  engagement_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  total_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  contacted_at TIMESTAMPTZ,
  hot_alerted_at TIMESTAMPTZ,
  sla_reminded_30m_at TIMESTAMPTZ,
  sla_escalated_2h_at TIMESTAMPTZ,
  hubspot_id TEXT,
  lost_reason TEXT CHECK (lost_reason IS NULL OR lost_reason IN ('no_budget', 'unresponsive', 'went_elsewhere', 'timing', 'other')),
  -- Stage 5 fields (sample / quote)
  sample_type TEXT CHECK (sample_type IS NULL OR sample_type IN ('free', 'paid')),
  sample_fee NUMERIC(10,2),
  shipping_address TEXT,
  quote_amount NUMERIC(12,2),
  dedupe_key TEXT,
  marketing_consent BOOLEAN NOT NULL DEFAULT false,
  is_existing_client BOOLEAN NOT NULL DEFAULT false,
  is_test BOOLEAN NOT NULL DEFAULT false,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_leads_email_norm ON leads (email_norm) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_phone_e164 ON leads (phone_e164) WHERE phone_e164 IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_website_domain ON leads (website_domain) WHERE website_domain IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_brand_trgm ON leads USING gin (brand_name gin_trgm_ops) WHERE brand_name IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_tier_status ON leads (tier, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_is_test ON leads (is_test);

-- 5. Submissions (returning lead asking about another service adds a submission, not a lead)
CREATE TABLE IF NOT EXISTS submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  services TEXT[] NOT NULL DEFAULT '{}',
  message TEXT,
  consent_contact BOOLEAN NOT NULL,
  consent_marketing BOOLEAN NOT NULL DEFAULT false,
  consent_text_version TEXT NOT NULL,
  consent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_submissions_lead ON submissions (lead_id);

-- 6. Outbound targets (pre-funnel until they reply)
CREATE TABLE IF NOT EXISTS outbound_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_name TEXT NOT NULL,
  website_domain TEXT,
  instagram TEXT,
  list_source TEXT NOT NULL,
  source_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  fit_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  contact_name TEXT,
  contact_role TEXT,
  email TEXT,
  email_norm TEXT,
  email_status TEXT NOT NULL DEFAULT 'none' CHECK (email_status IN ('verified', 'risky', 'none')),
  status TEXT NOT NULL DEFAULT 'target' CHECK (status IN ('target', 'contacted', 'replied', 'suppressed')),
  variant TEXT CHECK (variant IS NULL OR variant IN ('problem_led', 'sample_offer_led')),
  first_touch_at TIMESTAMPTZ,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  is_test BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbound_status ON outbound_targets (status);
CREATE INDEX IF NOT EXISTS idx_outbound_email_norm ON outbound_targets (email_norm);

-- 7. Intent signals (90-day expiry, counted inside fit cap of 70)
CREATE TABLE IF NOT EXISTS signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('lead', 'target')),
  subject_id UUID NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('new_launch', 'new_store', 'active_ads', 'hiring')),
  evidence_url TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '90 days'),
  points NUMERIC(5,2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_signals_subject ON signals (subject_type, subject_id);

-- 8. Events (email_sent, reply, bounce, sample_requested, sample_sent, calcom_booked, etc.)
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID REFERENCES leads(id) ON DELETE CASCADE,
  outbound_target_id UUID REFERENCES outbound_targets(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  idempotency_key TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_events_lead ON events (lead_id);
CREATE INDEX IF NOT EXISTS idx_events_type ON events (type);

-- 9. Experiments (e.g. 2x25 outbound first-line variants)
CREATE TABLE IF NOT EXISTS experiments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  variant TEXT NOT NULL,
  subject_id UUID NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_experiments_name ON experiments (name, variant);

-- 10. Ingest log (Postgres durability fallback if Redis/BullMQ is down)
CREATE TABLE IF NOT EXISTS ingest_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'processed', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ingest_log_status ON ingest_log (status, next_retry_at);

-- 11. Job audit (mirror of BullMQ for dashboard)
CREATE TABLE IF NOT EXISTS job_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id TEXT NOT NULL,
  queue TEXT NOT NULL,
  lead_id UUID,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_job_audit_queue ON job_audit (queue, status);

-- 12. Dead letters
CREATE TABLE IF NOT EXISTS dead_letters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  payload JSONB NOT NULL,
  error TEXT NOT NULL,
  failed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved BOOLEAN NOT NULL DEFAULT false
);

-- 13. Enrichment waterfall log
CREATE TABLE IF NOT EXISTS enrichment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type TEXT NOT NULL DEFAULT 'lead' CHECK (subject_type IN ('lead', 'target')),
  subject_id UUID NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('own_checks', 'clay', 'apollo', 'hunter')),
  waterfall_step INTEGER NOT NULL,
  hit BOOLEAN NOT NULL,
  raw JSONB NOT NULL DEFAULT '{}'::jsonb,
  credits_used NUMERIC(10,4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_enrichment_subject ON enrichment (subject_id);

-- 14. LLM qualification & blind human evaluation
CREATE TABLE IF NOT EXISTS qualification (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  output JSONB NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  human_label TEXT CHECK (human_label IS NULL OR human_label IN ('high', 'medium', 'low')),
  label_set TEXT CHECK (label_set IS NULL OR label_set IN ('dev', 'heldout'))
);

CREATE INDEX IF NOT EXISTS idx_qualification_lead ON qualification (lead_id);

-- 15. Messages sent (auto-reply, nurture, alerts)
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  template TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'sent'
);

-- 16. Stage history (audit log of every funnel stage transition)
CREATE TABLE IF NOT EXISTS stage_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  entered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  changed_by TEXT NOT NULL CHECK (changed_by IN ('system', 'human', 'webhook'))
);

CREATE INDEX IF NOT EXISTS idx_stage_history_lead ON stage_history (lead_id, entered_at);

-- 17. Near-duplicate review queue (pg_trgm fuzzy brand matches)
CREATE TABLE IF NOT EXISTS review_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  matched_lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  similarity NUMERIC(4,3) NOT NULL,
  reviewed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 18. Suppression list (checked before every outbound or nurture send)
CREATE TABLE IF NOT EXISTS suppression_list (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_or_domain TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL CHECK (reason IN ('bounce', 'opt_out', 'unsubscribe', 'complaint', 'manual')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 19. Cost ledger (credits and hours per lead/target)
CREATE TABLE IF NOT EXISTS cost_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL,
  item TEXT NOT NULL,
  units NUMERIC(10,4) NOT NULL DEFAULT 1,
  cost NUMERIC(10,4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cost_ledger_subject ON cost_ledger (subject_id);
