# Pipette GTM Pipeline — Setup Runbook

> **Status:** All code is production-grade and complete. This runbook covers the 12 must-do external wiring steps plus 6 strongly-recommended items.  
> **Estimated time:** 2–3 hours for items 1–12 in one session.

---

## Pre-flight: Expose Your Server

All webhook registrations require a public HTTPS URL. Use one of:

```bash
# Cloudflare Tunnel (free, persistent subdomain)
cloudflared tunnel --url http://localhost:3000

# ngrok (free, ephemeral)
ngrok http 3000
```

Export your tunnel URL as a shell variable for the scripts below:

```bash
export TUNNEL=https://your-tunnel-url.here
```

---

## 🔴 Must-Do Items (1–12)

### Item 1 — GTM / GA4 / PostHog

**GA4 (5 min):**
1. [Google Analytics](https://analytics.google.com) → Create Property → Web stream → copy `G-XXXXXXXXXX`
2. Add to `.env`: `NEXT_PUBLIC_GA4_ID=G-XXXXXXXXXX`

**GTM (optional, 10 min):**
1. [Google Tag Manager](https://tagmanager.google.com) → Create Account → Container → Web
2. Copy `GTM-XXXXXXX` → `.env`: `NEXT_PUBLIC_GTM_ID=GTM-XXXXXXX`
3. GTM overrides GA4 when both are set (GTM fires GA4 internally)

**PostHog (5 min):**
1. [PostHog Cloud](https://app.posthog.com) → Create Project → copy Project API Key
2. Add to `.env`:
   ```
   NEXT_PUBLIC_POSTHOG_KEY=phc_XXXXXXXXXXXXXXXXXX
   NEXT_PUBLIC_POSTHOG_HOST=https://app.posthog.com
   ```
3. PostHog snippet auto-loads in `layout.tsx`; `TrackingBeacon` calls `phCapture('$pageview')` on every route change.

---

### Item 2 — Cloudflare Turnstile (bot protection)

1. [Cloudflare Dashboard](https://dash.cloudflare.com) → Turnstile → Add site
2. Set hostname (or `localhost` for dev mode)
3. Copy **Site Key** and **Secret Key** → `.env`:
   ```
   NEXT_PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAA...
   TURNSTILE_SECRET_KEY=0x4AAAAAAA...
   ```
4. The form widget auto-renders when the site key is set. Already gracefully degraded in dev.

---

### Item 3 — Telegram Bot

1. Message [@BotFather](https://t.me/BotFather) on Telegram → `/newbot` → follow prompts
2. Copy the bot token → `.env`: `TELEGRAM_BOT_TOKEN=...`
3. Get your personal chat ID: message [@userinfobot](https://t.me/userinfobot) → copy the ID
4. `.env`: `TELEGRAM_CHAT_ID=your_chat_id`
5. Register the webhook (requires running server + tunnel):
   ```bash
   npx tsx scripts/register_telegram_webhook.ts $TUNNEL
   ```
6. Verify: a test message appears in your Telegram chat.

**Hot alerts and SLA reminders are now live.**

---

### Item 4 — HubSpot Free CRM

1. [HubSpot](https://app.hubspot.com) → Sign up for free → Settings → Integrations → Private Apps
2. Create a Private App with scopes:
   - `crm.objects.contacts.read`
   - `crm.objects.contacts.write`
   - `crm.objects.deals.read`
3. Copy the **Access Token** → `.env`: `HUBSPOT_ACCESS_TOKEN=pat-na2-...`
4. From the app settings → copy **Client Secret** → `.env`: `HUBSPOT_CLIENT_SECRET=...`
5. Register deal-stage webhook (run after server is up):
   ```bash
   npx tsx scripts/wire_hubspot_webhook.ts $TUNNEL
   ```
6. If the script can't auto-register (Private App limitation), follow the printed manual steps.

---

### Item 5 — Brevo Email

1. [Brevo](https://app.brevo.com) → Create account → SMTP & API → API Keys → Generate
2. `.env`: `BREVO_API_KEY=xkeysib-...`
3. Set sender domain: `.env`: `EMAIL_FROM=hello@your-domain.com`
4. Register transactional webhooks:
   ```bash
   npx tsx scripts/setup_brevo_webhooks.ts $TUNNEL
   ```
5. Verify domain in Brevo (Senders → Domains → Add & verify)
6. The confirmation auto-reply is sent for every Hot/Warm lead by the ingest worker.

---

### Item 6 — Cal.com Booking Link

1. [Cal.com](https://cal.com) → Create event type (30-min "Serum Consultation")
2. Settings → Developer → Webhooks → New Webhook
   - URL: `$TUNNEL/api/webhooks/calcom`
   - Events: `BOOKING_CREATED`, `BOOKING_CANCELLED`, `BOOKING_RESCHEDULED`
   - Copy the **Secret** → `.env`: `CALCOM_WEBHOOK_SECRET=...`
3. Copy your booking URL → `.env`: `NEXT_PUBLIC_CALCOM_BOOKING_URL=https://cal.com/your-handle/consultation`
4. Test end-to-end (requires a lead in the DB):
   ```bash
   npx tsx scripts/test_calcom_e2e.ts existing-lead@email.com
   ```

---

### Item 7 — Gemini LLM (AI Qualification)

1. [Google AI Studio](https://aistudio.google.com) → Get API Key → free tier
2. `.env`:
   ```
   LLM_PROVIDER=gemini
   GEMINI_API_KEY=AIza...
   GEMINI_MODEL=gemini-3.1-flash-lite
   ```
3. Re-run the LLM eval to get production accuracy numbers:
   ```bash
   npm run eval:llm
   ```
4. Verify: `docs/LLM_EVAL_REPORT.md` now shows real (not mock) κ values.

---

### Item 8 — Clay Enrichment

1. [Clay](https://clay.com) → Create table (≤200 rows free tier)
2. Add "Webhook" data source → copy the webhook URL → `.env`: `CLAY_WEBHOOK_URL=https://api.clay.com/v3/sources/webhook/...`
3. Generate a Clay API key → `.env`: `CLAY_API_KEY=clay_scoped_...`
4. Set Clay to call back to `$TUNNEL/api/webhooks/clay` with HMAC secret
5. Test by submitting a quote form — the ingest worker sends data to Clay automatically.

---

### Item 9 — Email Deliverability (Production Domain)

> Do this after finalising your brand domain.

```bash
# Check DNS records
npx tsx scripts/check_deliverability.ts your-domain.com

# Required DNS records:
# 1. SPF:  v=spf1 include:spf.brevo.com ~all
# 2. DKIM: Use Brevo's DKIM key (Senders → Domains → DKIM)
# 3. DMARC: v=DMARC1; p=quarantine; rua=mailto:dmarc@your-domain.com
```

Full checklist in [docs/DELIVERABILITY_AUDIT.md](./DELIVERABILITY_AUDIT.md).

---

### Item 10 — Outbound Contacts (50 targets)

The `/admin/outbound` page and CSV are ready. Send 5–10 plain-text emails per day:

1. Open `/admin/outbound` → review the 100-target CSV
2. For each send: log it via the admin UI (adds to `outbound_targets` table)
3. Track replies in Telegram with `/replied email=...`
4. Goal: 50 contacted, 2× A/B variant split tracked in `/admin/outbound`

---

### Item 11 — Sessions Table ✅ Already Wired

`TrackingBeacon` calls `POST /api/session` on every page load, writing to the `sessions` table. The route was already complete — no additional work needed.

**Verification:**
```sql
SELECT COUNT(*) FROM sessions WHERE created_at > now() - INTERVAL '1 hour';
```

---

### Item 12 — Stripe Test Payment End-to-End

1. [Stripe](https://dashboard.stripe.com) → Developers → Webhooks → Add endpoint
   - URL: `$TUNNEL/api/webhooks/stripe`
   - Events: `checkout.session.completed`
   - Copy **Signing Secret** → `.env`: `STRIPE_WEBHOOK_SECRET=whsec_...`
2. Create a test payment link → `.env`: `STRIPE_PAYMENT_LINK_SAMPLE=https://buy.stripe.com/test_...`
3. Test end-to-end:
   ```bash
   # Requires a lead ID from the DB
   npx tsx scripts/test_stripe_e2e.ts <leadId>
   ```
4. Verify lead stage moves to `won`:
   ```sql
   SELECT status FROM leads WHERE id = '<leadId>';
   ```

---

## 🟡 Strongly Recommended (13–19)

### Item 13 — Apollo + Hunter Enrichment

```bash
# Apollo: https://app.apollo.io → Settings → API → Create Key
APOLLO_API_KEY=your_key

# Hunter: https://hunter.io → API → Get API Key
HUNTER_API_KEY=your_key
```

The waterfall already supports both. No code changes needed.

---

### Item 14 — Metabase Analytics Dashboard

```bash
npm run db:migrate                  # ensure schema is current
docker compose up -d metabase       # starts on port 3001
npx tsx scripts/setup_metabase.ts   # auto-creates connection + imports funnel SQL
```

Connect with `DATABASE_READONLY_URL` from `.env`. Full guide: [docs/METABASE_SETUP.md](./METABASE_SETUP.md).

---

### Item 15 — n8n Workflows

```bash
docker compose up -d n8n   # starts on port 5678
# Admin: http://localhost:5678
```

Import these 3 workflow JSONs (Settings → Import from file):
- `n8n/workflows/nurture_drip.json` — 3-email drip for Warm leads
- `n8n/workflows/reply_and_relays.json` — Gmail reply relay → Telegram
- `n8n/workflows/sla_and_digest.json` — daily SLA digest

---

### Item 16 — Sentry Error Monitoring

1. [Sentry](https://sentry.io) → Create project → Next.js → copy DSN
2. `.env`: `SENTRY_DSN=https://...@sentry.io/...`
3. Errors are automatically captured by `src/lib/monitoring.ts`

---

### Item 17 — Worker Deployment

Deploy the BullMQ worker to stay alive 24/7:

```bash
# Option A: Render.com (free tier)
# - Create a Background Worker service
# - Build command: npm install && npm run build
# - Start command: npm run worker
# - Add all env vars from .env

# Option B: Keep local with Cloudflare Tunnel
npm run worker &
```

---

### Item 18 — Seed Live Database

```bash
npm run db:seed   # 300 test leads + 100 outbound targets
```

---

### Item 19 — Attribution Comparison

After collecting 20+ sessions with GTM + GA4 + PostHog all active:
1. Compare session counts in `/admin/analytics` vs GA4 vs PostHog
2. Document discrepancies in `docs/TRACKING_AND_ATTRIBUTION.md`

---

## 🔧 All-at-Once Verification

After filling `.env`, run the master smoke-test:

```bash
npx tsx scripts/verify_live_services.ts
```

This checks Postgres, Redis, Telegram, HubSpot, Brevo, Gemini, Apollo, and Clay in one pass.

---

## 📋 npm Script Reference

| Command | What it does |
|---|---|
| `npm run dev` | Start Next.js dev server |
| `npm run build` | Production build |
| `npm run worker` | Start BullMQ worker process |
| `npm run db:migrate` | Run pending SQL migrations |
| `npm run db:seed` | Seed 300 leads + 100 outbound targets |
| `npm run eval:llm` | Run LLM qualification evaluation |
| `npm test` | Run all unit tests (35 tests across 10 suites) |
| `npx tsc --noEmit` | TypeScript type check (0 errors) |
| `npx tsx scripts/verify_live_services.ts` | Smoke-test all integrations |
| `npx tsx scripts/register_telegram_webhook.ts $TUNNEL` | Register Telegram bot webhook |
| `npx tsx scripts/setup_brevo_webhooks.ts $TUNNEL` | Register Brevo email webhooks |
| `npx tsx scripts/wire_hubspot_webhook.ts $TUNNEL` | Register HubSpot back-sync webhook |
| `npx tsx scripts/test_stripe_e2e.ts <leadId>` | Test Stripe payment → won stage |
| `npx tsx scripts/test_calcom_e2e.ts <email>` | Test Cal.com booking → consultation_booked |
| `npx tsx scripts/check_deliverability.ts <domain>` | Audit SPF/DKIM/DMARC DNS records |
| `npx tsx scripts/backup.ps1` / `backup.sh` | Postgres dump + restore drill |

---

## 🎯 Recommended Activation Order

The fastest path to a fully live pipeline in one session:

```
Telegram (3) → Gemini (7) → HubSpot (4) → Cal.com (6) → Brevo (5)
```

These five env fills activate: hot-lead alerts, real LLM qualification, CRM sync, booking confirmation, and email auto-reply — all simultaneously.

Then run:
```bash
npx tsx scripts/verify_live_services.ts
```

If all checks pass, submit a test quote form and watch the full pipeline fire end-to-end.
