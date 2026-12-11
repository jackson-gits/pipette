# Serum GTM Engineering Capstone — Inbound & Outbound Lead Pipeline

An end-to-end, honest GTM engineering pipeline for a skincare serum manufacturing business (`BUSINESS_NAME` configured in [src/config/business.ts](src/config/business.ts)), built with **Next.js**, **Postgres**, **Redis / BullMQ**, **Clay**, **HubSpot**, **n8n**, and **Metabase**.

## Architecture Overview

Time-critical capture, deduplication, enrichment, LLM qualification, scoring, hot alerts, and CRM sync run in code and **never depend on n8n**. n8n handles nurture drips, daily digests, and reply relays.

```mermaid
flowchart LR
  V[Visitor + UTMs] --> MW[Next.js Middleware: 1st-party cookies + sessions]
  V --> QF[Quote Form: 5 services, Turnstile, 2 consents, UUID key]
  TG_IN[Telegram /addlead] --> ING[POST /api/ingest]
  OUT_REP[Outbound Reply] --> ING
  QF --> ING

  ING -->|Tx write + dedupe + pg_trgm| PG[(Postgres System of Record)]
  ING -->|Job IDs only| BQ[BullMQ / Redis]
  PG -.->|Redis outage fallback: ingest_log| W[Node Worker]
  BQ --> W

  W --> ENR[Enrichment Waterfall: Own Checks -> Clay -> Apollo -> Hunter]
  ENR --> LLM[LLM Qualification: Redacted + Zod + Rules Fallback]
  LLM --> SCR[Scoring Engine: Fit 70 + Decay 14d + Hysteresis]
  SCR --> RT{Routing}

  RT -->|Hot >= 65| TG[Telegram Alert + Mark Contacted]
  RT -->|Hot| BR[Brevo Auto-Reply + Cal.com / Quick Quote]
  RT -->|Warm + Consent| N8N[n8n Drip Days 0,2,5,9,14]
  RT -->|Custom Formula| DQ[Disqualified Template]

  SCR --> HS[HubSpot 1-way Score Sync]
  HS -->|Stage / Lost Webhook| PG
  CAL[Cal.com Webhook] --> PG
  STR[Stripe Test Payment -> Won] --> PG
  PG -->|metabase_ro| MB[Metabase + Funnel SQL]
```

## Source of Truth & Sync Loop Prevention

| Domain | System of Record | Sync Direction & Guard |
| --- | --- | --- |
| Scores (`fit_score`, `engagement_score`, `total_score`), `tier`, `consent`, `contacted_at`, event history | **Postgres** | Synced **one-way** to HubSpot (`gtm_sync_origin = postgres`) |
| Deal stage, `lost_reason` | **HubSpot** | Synced **back to Postgres** via signature-verified webhook; events with `changeSource = INTEGRATION` are ignored to prevent loops |

**Time handling:** All database timestamps are stored in UTC (`TIMESTAMPTZ`). All UI display, SLA business hours (9:00 AM – 9:00 PM), and n8n schedules operate in **IST (`Asia/Kolkata`)**.

## Quick Start

1. **Copy environment file:**
   ```bash
   cp .env.example .env
   ```
2. **Start Postgres, Redis, n8n, and Metabase:**
   ```bash
   docker compose up -d
   ```
3. **Run database migrations & seed synthetic test data (300 test leads + 100 outbound targets):**
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. **Start the Next.js app and BullMQ worker:**
   ```bash
   npm run dev
   npm run worker
   ```
5. **Run automated tests, drills, and LLM held-out evaluation:**
   ```bash
   npm test
   npm run drills
   npm run eval:llm
   ```

## Routes & Modules

- `/` — Public Quote Request form (5 services, 2 DPDP consent checkboxes, honeypot, Turnstile, UUID idempotency key)
- `/privacy` — Privacy & DPDP Act notice
- `/admin` — Ops Command Center protected by `ADMIN_API_TOKEN` (Postgres/Redis health, DLQ count, job audit, `is_test` toggle)
- `/admin/leads` — Leads table (IST timestamps), manual entry path, Stage 5 sample/quote modal, intent signals, lead inspector, near-duplicate `review_queue`, DPDP deletion
- `/admin/scoring` — Interactive weight-tuning simulator
- `/admin/outbound` — 100 outbound targets (`clay/outbound_sample_100.csv`), `suppression_list`, 2×25 variant experiment
- `/admin/analytics` — Funnel SQL (`reached at least stage N`), weekly cohorts, attribution comparison, enrichment hit rate, LLM held-out confusion matrix & Cohen's κ, daily sessions

## Documentation

- [ICP & Funnel Definitions](docs/ICP_AND_FUNNEL.md)
- [Tracking & Attribution Reconciliation](docs/TRACKING_AND_ATTRIBUTION.md)
- [LLM Qualification Evaluation Report](docs/LLM_EVAL_REPORT.md)
- [Failure Drills & Backup Restore Report](docs/DRILLS_AND_BACKUP_REPORT.md)
- [Email Deliverability Audit Checklist](docs/DELIVERABILITY_AUDIT.md)
- [Metabase BI Dashboard Setup](docs/METABASE_SETUP.md)
- [DPDP Data Deletion Runbook](docs/DELETION_RUNBOOK.md)
- [90-Second Demo Script](docs/DEMO_SCRIPT.md)
- [Case Study & Post Drafts](docs/CASE_STUDY_AND_POSTS.md)

## What the Numbers Do and Do Not Prove

- All scoring weights (`fit_score` cap 70, `engagement_score` cap 30, 14-day half-life, Hot entry 65 / exit 55) are initial hypotheses until validated against real won/lost outcomes.
- Every rate in the dashboard displays its sample size `n` and excludes `is_test = true` by default.
- The 2×25 outbound first-line experiment (`problem_led` vs `sample_offer_led`) and the 50–100 lead LLM held-out set have wide confidence intervals; they surface directional misses rather than statistical proof.
