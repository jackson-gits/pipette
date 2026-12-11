# 90-Second Loom Demo Script

1. **0:00–0:20 — Public Quote Form & Attribution (`/`)**
   - Open `http://localhost:3000/?utm_source=instagram_ads&utm_medium=cpc&utm_campaign=serum_q4`.
   - Show first-party attribution cookies (`pipette_anon_id`, `pipette_first_touch`), the 5 core services (no-MOQ / low-MOQ), 2 DPDP consent checkboxes, and submit a complete live brand request.
   - Show immediate `Hot` tier response (`>= 65/100`), Cal.com booking CTA, and UUID idempotency protection.
2. **0:20–0:40 — Worker Pipeline, Hot Alert & HubSpot Sync**
   - Show BullMQ worker logs running `enrich` -> `qualify` (Gemini + Zod + PII redaction) -> `score` -> `notify` -> `crm-sync`.
   - Show the Telegram Hot Lead alert with the **Mark contacted** inline button and HubSpot contact record synced with `gtm_sync_origin = postgres`.
3. **0:40–1:05 — Ops Console, Weight Simulator & Funnel SQL (`/admin`)**
   - Unlock `/admin` with `ADMIN_API_TOKEN`, show Postgres/Redis/Worker health, open `/admin/leads` (Lead Inspector + Stage 5 Sample/Quote), then `/admin/scoring` (adjust fit sliders live to re-rank leads).
   - Open `/admin/analytics` (or Metabase at `http://localhost:3002`) showing `reached at least stage N` conversion, enrichment hit rates, LLM held-out confusion matrix (`n=18`, `100.0%` agreement, $\kappa=1.0$), and `is_test` toggle.
4. **1:05–1:30 — Outbound Module & Honest Caveats (`/admin/outbound`)**
   - Show the 100 target brands (`clay/outbound_sample_100.csv`), plain-text `problem_led` vs `sample_offer_led` draft preview, `suppression_list` enforcement, and `Reply -> Lead` promotion through the same ingest pipeline.
