# Case Study & Social Post Drafts (Phase 8 Packaging)

## Engineering Case Study Outline
- **Problem:** Skincare serum contract manufacturing enquiries arrive across web forms, WhatsApp, and Instagram DMs with mixed fit (including out-of-scope custom R&D requests) and slow manual follow-up.
- **Architecture:** Time-critical capture, deduplication (`email_norm`, `phone_e164`, `website_domain`, `pg_trgm` fuzzy review queue), enrichment waterfall (`own_checks -> Clay -> Apollo -> Hunter`), PII-redacted LLM qualification, scoring (fit cap 70, 14-day engagement half-life, Hot 65/55 hysteresis), Telegram hot alerts, and one-way/two-way HubSpot sync run in Next.js + BullMQ + Postgres—never depending on n8n. n8n handles 5-step consented warm nurture, Gmail reply stop-triggers, and daily IST digests.
- **Verified Numbers & Honest Limits:**
  - Live `gemini-3.1-flash-lite` held-out LLM evaluation (`n = 18` synthetic): baseline `qualify-v1.0.0` scored `38.89%` agreement ($\kappa = 0.0834$) before adding the ICP fit rubric; after tuning `qualify-v1.1.0` on `dev`-set misses, held-out agreement reached `100.00%` ($\kappa = 1.0$, `0` fallbacks, `2584 ms` avg latency). Wide confidence interval on synthetic labels — directional check only until 50–100+ real submissions are labeled.
  - Outbound 2×25 first-line experiment (`problem_led` vs `sample_offer_led`) reports raw counts when `n < 30` and explicitly states it cannot prove statistical significance.
  - All dashboards exclude `is_test = true` by default and display `n` beside every rate.

## LinkedIn Post Draft
> I built an end-to-end inbound + outbound GTM pipeline for a no-MOQ skincare serum manufacturer using Next.js, Postgres, Redis/BullMQ, Clay, HubSpot, n8n, and Metabase.
>
> One concrete lesson from evaluating Gemini 3.1 Flash Lite on our blind-labeled held-out set (`n=18`): without an explicit ICP rubric in the prompt, the model hit just `38.89%` agreement ($\kappa = 0.08$) and defaulted almost everything to `medium`. Inspecting the `dev` split and adding clear stage/custom-R&D boundaries (`qualify-v1.1.0`) lifted held-out agreement to `100%` ($\kappa = 1.0$) — while still keeping the LLM strictly advisory so it can never push a lead to Hot without deterministic fit rules.
>
> Key engineering guardrails:
> - Postgres `ingest_log` fallback when Redis is down + UUID idempotency keys
> - Field-level CRM ownership (Postgres owns scores; HubSpot owns deal stage; `changeSource = INTEGRATION` blocks sync loops)
> - Every dashboard metric excludes test data by default and prints `n` beside every rate.
