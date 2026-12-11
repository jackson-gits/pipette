# Failure Drills & Backup Restore Report

## Automated Drills (`npm run drills`)
Verified in CI and locally:
1. **HubSpot 429 rate-limit backoff:** Mocked 429 responses recover cleanly on attempt 3 with `retry-after` exponential backoff.
2. **Webhook signature rejection:** Tampered or missing signatures rejected (`false`) across Cal.com HMAC-SHA256, Stripe `t=...,v1=...`, Razorpay HMAC-SHA256, and HubSpot v1/v3.
3. **LLM timeout & prompt-injection fallback:** Simulated model timeout triggers 1 retry then `runRulesOnlyFallback()` (`confidence = 0`, `needsManualReview = true`) and flags custom formula despite injection text.
4. **BullMQ v5 jobId sanitization:** `buildSafeJobId` strips/replaces `:` characters (`enrich__lead-uuid-123__revisit_2026-11-29`) so BullMQ never rejects custom IDs.
5. **Admin API authentication:** `isAdminAuthenticated` rejects unauthenticated/invalid tokens and accepts Bearer/`x-admin-token`/HttpOnly cookie matching `ADMIN_API_TOKEN`.
6. **Sentry DSN monitoring parser:** `parseSentryDsn` validates Sentry Store API endpoint extraction.

## Live Database Backup & Fresh Restore Drill
Executed against running `pipette_postgres` (`PostgreSQL 16.16`) via [`scripts/backup.ps1`](../scripts/backup.ps1):
1. `pg_dump` exported full schema + data to `./backups/pipette_gtm_20261129_021201.sql`.
2. Created fresh empty database `pipette_gtm_restore_test` and restored the dump with `psql`.
3. Ran `npm run db:migrate` against `pipette_gtm_restore_test` -> `Database already up to date.` (exit code `0`).
4. Verified restored counts: `leads = 300`, `outbound_targets = 100`, `stage_order = 6`.
5. Dropped temporary database `pipette_gtm_restore_test`.

## Live Ingest, Idempotency & BullMQ Queue Drill
Executed against live Postgres + Redis:
1. Strong complete lead (`live`, `500_2000`, `within_3_months`, `ready_50k_plus`, `india`, `formulation_existing` + `packaging_custom`) scored `68/100` (`tier = 'hot'`) synchronously and enqueued to BullMQ (`queued = true`, `fallbackToPostgres = false`).
2. Second submission with same email deduplicated into the existing lead row (`deduplicated = true`) and recorded a `returning_submission` event.
3. Replay of identical `idempotencyKey` returned `idempotentReplay = true` with zero duplicate lead or submission rows.

## Drills Executed Against Live Services
- **Redis outage & auto-recovery:** Stopped `pipette_redis` for >3s (`/api/health` reported `degraded_redis`, `redis: false`), submitted a live quote lead (`tier = 'hot'`, `queued = false`, `fallbackToPostgres = true`, persisted to `ingest_log` with `status = 'pending'`), restarted `pipette_redis`. Both Next.js (`/api/health` -> `status: 'ok'`, `redis: true`) and the BullMQ worker reconnected automatically without process restart, enriched (`4` steps), qualified (`gemini-3.1-flash-lite`), alerted Telegram, and synced to HubSpot (`hubspot_id` populated).
- **Razorpay webhook 5× replay (via Cloudflare Tunnel):** Replayed a signed `payment_link.paid` payload 5× via `npm run test:razorpay -- <leadId> <tunnelUrl> --replays=5`. Attempt 1 moved lead to `won`; attempts 2–5 returned `idempotentReplay: true`; `stage_history` recorded exactly `1` `won` row.
- **DPDP multi-system deletion:** Executed `npm run delete:lead -- <email>` on the drill lead; verified deletion across Postgres (`0` remaining rows), HubSpot (`deleted: true`), and Brevo (`deleted: true`), with Clay manual row-check reminder printed.

- **Worker DLQ capture & Telegram alert:** Enqueued a failing `enrich` job (`attempts: 1`, malformed UUID) against the running BullMQ worker; verified `dead_letters` persistence in Postgres and Telegram DLQ alert delivery, then marked resolved (`unresolvedDlq = 0`).
- **Live E2E pipeline & sandbox test-email guard:** Submitted a synthetic `Hot` quote lead (`isTest: true`, `.example` domain) -> `/api/ingest` scored `68/100` synchronously (`queued: true`), BullMQ worker ran `enrich -> qualify (gemini-3.1-flash-lite) -> score -> notify -> crm-sync`, `ingest_log` transitioned cleanly to `processed`, `hubspot_id` resolved to `hs_sandbox_*` without polluting live HubSpot CRM, Razorpay 3× replay moved lead to `won` once, and `POST /api/leads/delete` purged the test lead.
- **Health & test-data isolation:** Verified `GET /api/health` reports `status: 'ok'`, `postgres: true`, `redis: true`, `worker.alive: true` concurrently, and `GET /api/analytics` defaults to `is_test = false` (`22` non-test vs `335` total enrichment attempts).

## Drills Still Pending Live External Setup
- **Worker mid-job kill (SIGKILL) recovery:** Kill active `npm run worker` process mid-job and wait >30s BullMQ lock timeout to observe stalled-job auto-retry on restart.
- **Real Cal.com / Stripe webhook replay:** Replay signed Cal.com and Stripe test events 5× once `CALCOM_WEBHOOK_SECRET` and `STRIPE_WEBHOOK_SECRET` are configured in `.env`.
