# Serum GTM Engineering Capstone: Inbound and Outbound Lead Pipeline

Revision 3. A GTM-engineering capstone for the serum manufacturing business: one system that captures inbound leads, builds and enriches an outbound target list, qualifies and scores both with the same rules, routes them, syncs to a CRM and reports honest funnel metrics. It runs on a free stack with Clay, HubSpot, n8n and Postgres at the centre, because those are the tools GTM job posts name.

Assumes 2 to 3 hours a day, about 42 working days for the core build, plus about 6 optional days. Free-tier limits change often, so check each pricing page before depending on a number. The business name is not final: keep it in one config value and use a placeholder subdomain until it is.

## What a GTM engineer does, and how this project maps

This project is proof that you can run a whole lead-to-meeting system, inbound and outbound, on real tools and measure it honestly.

| What GTM job posts ask for | Where it is in this project |
| --- | --- |
| Tracking and attribution (GTM, GA4, product analytics) | Phase 1: Google Tag Manager with GA4 and PostHog, compared against your own server-side snippet |
| Enrichment waterfalls and AI research | Phases 2 and 6: Clay, Apollo, Hunter, LLM qualification |
| Scoring and routing logic | Phases 3 and 4 |
| CRM and automation | Phases 4 and 5: HubSpot, n8n, Salesforce Developer Edition (optional) |
| Outbound list building and personalisation | Phase 6: 100 target brands, 50 contacted |
| Deliverability | Phase 7: email lab with SPF, DKIM, DMARC and spam tests |
| Experiments and reporting | Phase 7: one tested variant pair, dashboard with n on every rate |
| Documentation and enablement | Phase 8: READMEs, public Clay and n8n templates, write-ups |

**How to describe it:** you built and measured an inbound and outbound pipeline for a real serum manufacturing business using Clay, HubSpot, n8n and Postgres, and wrote down what the numbers do and do not prove.

## 1. Goals and success metrics

**Primary goal:** a quote request becomes a scored, tiered lead in the CRM within a minute, and a hot lead alerts your phone, even if n8n is down.

**Learning goals:** idempotent webhooks, a Postgres job queue with retries and dead letters, LLM structured output with measured accuracy, scoring with decay and hysteresis, SLA routing, one-way and two-way CRM sync, funnel SQL.

**Metrics to report (real leads only, test data excluded, every rate shown with its sample size n):**

- Visitor to quote-request rate (bots excluded)
- Quote-request to qualified rate
- Qualified to consultation-booked rate
- Sample-requested rate and sample-sent rate, both by first-touch source
- Median time to first response for hot leads, measured from `created_at` to `contacted_at`
- LLM agreement with your hand labels (agreement, Cohen's kappa, per-label results, on a held-out set)
- Credits used per qualified lead, plus your own hours per lead. On free tiers the rupee cost is near zero and tells you little.

**Outbound and GTM metrics:**

- Enrichment hit rate and credits per verified email, by provider
- Outbound reply rate, positive-reply rate and meeting rate (counts, not percentages, when n is under 30)
- Cost per meeting booked: credits plus your hours, inbound and outbound side by side
- Deliverability checks: SPF, DKIM and DMARC pass, spam-test score, bounce rate
- Result of one experiment (two variants), with n and a plain statement of what it cannot prove
- Attribution agreement between your own snippet, GA4 and PostHog

## 2. Funnel definition

Stages in order. Store every entry in `stage_history` with who or what caused it (`changed_by`: system, human or webhook).

1. **Visitor:** a tracked session (`sessions` table, bots flagged).
2. **Lead:** submitted the quote form (or was added through the manual path) with contact consent.
3. **Qualified:** passed LLM and rule checks as a fit for at least one of the five services.
4. **Consultation booked:** booked a call through Cal.com.
5. **Sample or quote sent:** you mark it manually in the CRM or with a Telegram command.
6. **Won:** paid sample or first order.

**Exit states:**

- **Disqualified:** not a fit (wants a fully custom formula, outside serviceable volume or region). Gets the polite template reply, never the drip.
- **Lost:** a fit that did not convert. Requires a reason: no budget, unresponsive, went elsewhere, timing, other.

**Rules:**

- Stages can be skipped (a lead can book without being marked Qualified) and moved backward. All funnel queries count 'reached at least stage N', not 'passed through stage N'.
- Lost reasons are reviewed monthly by hand and used to adjust weights. They never auto-tune the score.
- Stage 5 has its own fields: free or paid sample, sample fee, shipping address, quote amount.

**Origin and source taxonomy:** every lead and target carries `origin` (inbound, outbound or referral), `channel` (for example organic, email, instagram\_dm, whatsapp) and `campaign`. Outbound targets start before the funnel and enter it when they reply:

1. **Target:** on the list, enriched and scored, not yet contacted.
2. **Contacted:** first touch sent and logged in `events`.
3. **Replied:** a positive or neutral reply creates a Lead with origin outbound through the same ingest, so dedupe and idempotency apply.

A bounce or opt-out marks the target suppressed, and a suppression list is checked before every send.

**The five services** (service interest is a multi-select on the form):

1. Formulation using your existing formulas with available packaging, no MOQ
2. Packaging with customisation, low MOQ
3. Packaging and filling of the client's own solution, no MOQ
4. Label and outer carton designing, no MOQ
5. Label stamping, no MOQ

## 3. Architecture overview

**Time-critical path (in code, never depends on n8n):** ingest, dedupe, enrich, qualify, score, tier, Telegram alert for hot leads, HubSpot sync.

**Glue (n8n):** nurture emails, SLA reminders, daily digest, Brevo and Cal.com event relays.

Data flow:

1. A visitor lands with UTMs. Google Tag Manager loads GA4 and PostHog. Your own Next.js middleware sets first-party, server-side cookies (first-touch, last-touch, `anonymous_id`) and writes a `sessions` row. Your snippet is the source of truth, and GA4 and PostHog are the comparison.
2. The visitor submits the quote form with a browser-generated UUID idempotency key, the `anonymous_id` and the touch data. Cloudflare Turnstile and a honeypot guard it.
3. The Next.js API route validates, normalises and dedupes, writes the lead, a `submissions` row and an `ingest_log` row, adds a BullMQ job and returns a clear response.
4. A long-running Node worker consumes BullMQ queues (enrich, qualify, score, notify, crm-sync) with retries, exponential backoff and a dead-letter queue. Redis runs on Upstash free or in Docker. The worker runs on Render, Railway or locally behind a Cloudflare Tunnel while developing. Postgres stays the system of record, and queue jobs carry only ids.
5. Enrichment runs your own checks first, then a Clay table (a waterfall across providers) for leads that pass a cheap filter, with Apollo and Hunter as backups. Credits are logged in `cost_ledger`.
6. The LLM qualifies the lead, then the scoring function sets fit, engagement and tier.
7. Tier decides routing. Hot sends a Telegram alert with a Mark contacted button and an auto-reply with the booking link. Warm joins the drip (marketing consent required). Cold goes to the newsletter list or the weekly review.
8. The lead and stage sync to HubSpot, the primary CRM. Salesforce Developer Edition can mirror it as an optional learning track.
9. Webhooks come in from Cal.com (bookings) and Stripe test mode (a paid sample moves the lead to Won). Inspect payloads on Webhook.site first, then receive them locally through ngrok or a Cloudflare Tunnel.
10. Outbound targets run through the same enrich, score and route steps. Metabase, with optional dbt Core models, reads from Postgres through a read-only role.

**Source of truth (write this in the README):**

- Postgres owns scores, tier, consent, `contacted_at` and the event history.
- HubSpot owns deal stage and lost reason.
- Scores sync to HubSpot one way. Stage changes come back by webhook. Tag every change with its origin so the two systems cannot loop.

**Manual entry path:** a Telegram `/addlead` command (or a small admin form) writes through the same ingest with `source` set to whatsapp, instagram\_dm or referral. Many B2B enquiries never touch the web form, and this keeps them in the funnel and in attribution.

**Time:** store all timestamps in UTC, display and schedule in IST.

## 4. Tool stack and free-tier notes

Free tiers change often, so check each pricing page before you commit. The Clay figures below are as reported to me and not verified here.

| Stage | Tools | What you use them for |
| --- | --- | --- |
| Capture and attribution | Google Tag Manager, GA4, PostHog, your own Next.js middleware, Cloudflare Turnstile | Industry-standard tagging, product-analytics funnels, and a server-side cookie you control. Build your own first, then compare. |
| Event pipeline | Cal.com, Stripe test mode, Webhook.site, ngrok or Cloudflare Tunnel | Real webhook payloads: bookings, and a test-mode paid sample for Won. |
| Queue and hosting | BullMQ, Redis (Upstash free or Docker), Render, Railway or Supabase, Netlify or Cloudflare Pages for the site | Retries, backoff and dead-letter queues. Free hosts may sleep, so ping the worker. |
| Database | Postgres on Supabase or Neon | System of record, with row-level security on. |
| Enrichment | Clay free (reported: 100 Data Credits and 500 Actions a month, 200-row tables), Apollo free, Hunter free | Waterfalls and research on a small labelled sample. Clay's email sequencer is not on the free plan, so do not plan to send from Clay. |
| AI qualification | Google AI Studio free tier or Ollama | JSON classification. Check rate limits and data-use terms. |
| CRM | HubSpot Free (primary), Salesforce Developer Edition (optional), Trailhead | Workflows, forms and API. Flows, custom objects and SOQL practice with public badges. |
| Automation | n8n Community Edition self-hosted, Make free (one optional comparison build) | Nurture, SLA reminders and glue. |
| Analytics | Metabase in Docker, Looker Studio, dbt Core (optional) | Dashboards, and tested data models if you add dbt. |
| Email lab | MXToolbox, Mail-Tester, Google Postmaster Tools, Brevo or Resend free, a free DMARC report service | Check SPF, DKIM, DMARC and reputation. Brevo and Resend are for transactional and consented mail, not cold outreach. |
| Alerts | Telegram bot, click-to-WhatsApp link | Hot-lead alerts and the manual add-lead path. |
| Diagrams and demo | Excalidraw, draw.io or Mermaid, Loom free | Mermaid renders directly in a GitHub README. |
| Exposure | HubSpot Academy, Trailhead, Clay University and community, n8n and Make template galleries, GitHub, LinkedIn | Public proof: badges, shared templates, repos and posts with one number each. |

**Starting stack:** Clay free, HubSpot Free, n8n self-hosted, Supabase Postgres, Metabase and GitHub. Each one is something GTM job posts ask for by name. Add the rest phase by phase.

**Not used:** Instantly and Smartlead are paid, so outbound is sent manually from your own authenticated domain. Vercel's free tier is, as far as I know, for non-commercial use, so check before using it for a business.

**Monitoring and backups:** an uptime monitor on the ingest route and the worker, Sentry free tier, a Telegram alert on any dead-letter job, a daily heartbeat message, and a nightly `pg_dump` to free storage.

## 5. Data model

Columns that matter:

- **sessions:** id, anonymous\_id, first\_seen, landing\_page, referrer, utm\_source, utm\_medium, utm\_campaign, is\_bot
- **leads:** id, created\_at, name, email, email\_norm, phone\_e164, brand\_name, website, website\_domain, instagram, brand\_stage, has\_formula (bool), has\_packaging (bool), expected\_volume, timeline, budget\_signal, origin, channel, source, medium, campaign, first\_touch (jsonb), last\_touch (jsonb), anonymous\_id, status, tier, fit\_score, engagement\_score, total\_score, contacted\_at, hot\_alerted\_at, hubspot\_id, lost\_reason, dedupe\_key, marketing\_consent, is\_test, deleted\_at
- **submissions:** id, lead\_id, idempotency\_key (unique), services (text\[\]), message, consent\_contact, consent\_marketing, consent\_text\_version, consent\_at, ip\_hash, created\_at. A returning lead asking about another service adds a submission, not a lead.
- **outbound\_targets:** id, brand\_name, website\_domain, instagram, list\_source, fit\_score, contact\_name, contact\_role, email, email\_status (verified, risky, none), status (target, contacted, replied, suppressed), variant, first\_touch\_at, lead\_id (set when they reply)
- **signals:** id, subject (lead or target), type (new\_launch, new\_store, active\_ads, hiring), evidence\_url, detected\_at, expires\_at, points
- **events:** id, lead\_id, type, payload (jsonb), occurred\_at, idempotency\_key (unique). Includes `sample_requested`, `email_sent`, `reply`, `bounce`.
- **experiments:** id, name, hypothesis, variant, subject\_id, outcome, created\_at
- **ingest\_log:** id, source, payload, status, attempts, last\_error, next\_retry\_at, created\_at
- **job\_audit:** job\_id, queue, status, attempts, last\_error (a mirror of BullMQ for the dashboard)
- **dead\_letters:** id, source, payload, error, failed\_at, resolved
- **enrichment:** subject\_id, provider, waterfall\_step, hit (bool), raw, credits\_used, created\_at
- **qualification:** lead\_id, model, prompt\_version, output (jsonb), latency\_ms, created\_at, human\_label, label\_set (dev or heldout)
- **messages:** id, lead\_id, channel, template, sent\_at, status
- **stage\_history:** lead\_id, stage, entered\_at, changed\_by
- **stage\_order:** stage, ord
- **review\_queue:** lead\_id, matched\_lead\_id, similarity, reviewed (near-duplicate matches)
- **suppression\_list:** email or domain, reason, added\_at (checked before every send)
- **cost\_ledger:** id, subject\_id, item, units, cost

**Deduplication:** match on lowercase email with plus-tags stripped (a matching key only: never overwrite the stored email), phone in E.164, and website domain. Use pg\_trgm similarity on brand name for fuzzy matches and send near-matches to `review_queue` instead of auto-merging.

**Idempotency:** the form UUID is a unique key on `submissions`, so a double click or retry creates one submission. For webhooks, use the provider's own event or booking id.

## 6. Phase plan

Each phase ends with an exit gate and the next one starts only when it passes.

| Phase | Goal | Days | Exit gate |
| --- | --- | --- | --- |
| 0. Foundation | Repo, accounts, schema, written ICP, stack and hosting decisions | 3 | Migrations apply on a fresh database, ICP, stage definitions and source-of-truth note written |
| 1. Capture, attribution and ingest | GTM with GA4 and PostHog, own cookie, form, idempotent ingest, BullMQ retries, manual entry | 7 | Duplicate submit makes one lead, a database or Redis outage recovers through retries, GA4, PostHog and your snippet record the same test visit |
| 2. Enrich and qualify | Own checks, Clay waterfall, Apollo and Hunter, LLM classification | 5 | Every lead has stored LLM output, held-out accuracy and per-provider hit rate written down |
| 3. Score, signals and tier | Scoring, intent signals, decay, hysteresis, tuning page | 3 | Every lead has fit, engagement and tier |
| 4. Route, alert, nurture | Telegram, SLA, drip, reply handling | 5 | Hot lead alerts you, drip stops on reply |
| 5. CRM and webhooks | HubSpot sync, Cal.com bookings, Stripe test payment to Won, end-to-end test | 4 | A test lead goes form to HubSpot to booking to Won with no manual steps |
| 6. Outbound module | 100 targets, Clay enrichment, scoring, 50 contacted manually, one experiment | 5 | 50 touches logged, replies and bounces tracked, results reported with n |
| 7. Analytics, experiments, email lab, hardening | Funnel SQL, dashboard, deliverability audit, monitoring, backups, drills | 7 | All metrics show with test data excluded, deliverability audit written, every drill passes |
| 8. Packaging and exposure | READMEs, demo, templates, badges, posts | 3 | Everything published |

### Phase 0: Foundation and decisions

- Create the repo, Next.js project, Supabase project and environment config. The business name lives in one config value.
- Write the ICP (inbound and outbound) and the funnel stage definitions (section 2) into the README: who you serve best and who you do not, per service.
- Create accounts: HubSpot, Cal.com, Brevo or Resend, a Telegram bot, Clay, Apollo, Hunter, Google Tag Manager and GA4, PostHog, Stripe (test mode), Upstash or Docker Redis, Cloudflare (Turnstile and Tunnel).
- Decide hosting: where the BullMQ worker and n8n run, and how a free host is kept awake. Alerts stay in code.
- Decide the domain plan. Do not buy the final domain until the name is final. Use a placeholder subdomain to test SPF, DKIM and DMARC.
- Write the source-of-truth note (section 3) and the schema migrations, including `stage_order`.
- Set up CI with a migration check.

### Phase 1: Capture, attribution and ingest

- Set up a Google Tag Manager container with GA4 and PostHog. Build your own tracking first (server-side cookies, `sessions` write, bot flag), then compare all three on the same test visits.
- Build the quote form: validation, **two consent checkboxes** (contact for this quote, required; marketing emails, optional), privacy link, idempotency key. Fields: services (multi-select of the five), do you have a formula, do you have packaging, expected volume, brand stage, timeline, website or Instagram, message.
- Store the consent text version, timestamp and hashed IP on every submission.
- Build the ingest route: validate, normalise, dedupe, write lead, submission and log rows, enqueue a BullMQ job, return a clear response. Add rate limiting, honeypot, Turnstile, a disposable-email blocklist and an MX check. Suspect leads get `status = review`, not deletion.
- Build the queue worker: one queue per step, retries with exponential backoff (about 1 min, 5 min, 30 min, 2 h, 12 h), then the dead-letter queue, which triggers a Telegram alert. Mirror job state into `job_audit`.
- Receive webhooks locally: inspect a Cal.com payload on Webhook.site, then receive it through ngrok or a Cloudflare Tunnel with signature verification.
- Build the Telegram `/addlead` manual path through the same ingest.
- Test duplicate submissions, malformed payloads, a database outage and a Redis outage. Write down what you found.

### Phase 2: Enrich and qualify

- Build the enrichment step as a fixed waterfall: your own checks (website reachable, domain age, Instagram present), then Clay, then Apollo, then Hunter, stopping at the first verified hit. Run it only on leads that pass a cheap filter, and record credits and hit or miss per step in `enrichment` and `cost_ledger`.
- Stay inside Clay's free limits (check the current numbers): tables of up to 200 rows, credits spent on pre-filtered rows only. AI research inside Clay is optional.
- Write the LLM prompt and JSON schema (section 8). Redact email and phone before sending text to the model.
- Implement the call with schema validation, one retry on bad JSON, a defined rules-only fallback, and logged latency, model and `prompt_version`.
- Hand-label 50 to 100 leads (real ones plus realistic test ones, clearly tagged). **Label blind**, before seeing model output. Split about 70/30 into a dev set for prompt tuning and a held-out set for the final number.
- Report agreement, Cohen's kappa, a confusion matrix and the hit rate per enrichment provider, and say plainly that a sample this size gives a wide interval.

### Phase 3: Score, signals and tier

- Implement scoring (section 7) with decay as a scheduled job and tier hysteresis.
- Add intent signals (new store or launch, active ads, hiring), each with an evidence link and a 90-day expiry.
- Build an internal page where you change weights and watch rankings change. This is the best interview demo of the phase.
- Backtest against any won or lost leads you have. Say honestly if the sample is too small to prove anything.
- Write unit tests for the scoring function and decay maths.

### Phase 4: Route, alert and nurture

- Telegram hot alert: name, brand, service, score, CRM link, and a **Mark contacted** inline button whose callback sets `contacted_at`.
- Cal.com webhook with signature verification, handled idempotently. A booking moves the stage and adds engagement points.
- SLA check in n8n: no `contacted_at` within 30 minutes triggers a reminder, and after 2 hours a second alert. SLA runs in business hours (for example 9am to 9pm IST). Outside them, alerts are queued and the auto-reply says when to expect a response.
- Nurture sequence (section 10) in Brevo, triggered by tier, only for leads with marketing consent. Track opens and clicks into `events` where the free tier allows.
- **Reply handling for v1:** each email uses a dedicated Reply-To address feeding an n8n Gmail trigger that marks the lead as replied and stops the drip. A Telegram `/replied` command is the fallback.
- Routing rules module (section 9) with the special cases.

### Phase 5: CRM sync and end-to-end test

- Build the HubSpot sync: field mapping, create or update by email, stage mapping, loop prevention, rate-limit handling. Verify HubSpot webhook signatures.
- The Cal.com booking webhook moves the lead to Consultation booked (idempotent, signature verified).
- Create a Stripe test-mode payment link for a paid sample. Its `checkout.session.completed` webhook moves the lead to Won, idempotent by event id.
- Optional (about 3 days, section 18): mirror leads into Salesforce Developer Edition with a custom object, a Flow and a validation rule, report on them with SOQL, and earn the matching Trailhead badges.
- Run an end-to-end test with twenty test leads across all tiers and all five services.

### Phase 6: Outbound module

- Write the outbound ICP: brands that sell or plan to sell skincare serums and could use at least one of the five services.
- Build a list of 100 target brands by hand from public sources (Instagram, store directories, marketplace listings, launch announcements). One Clay table holds up to 200 rows on the reported free plan, so 100 fits with room.
- Enrich in Clay: domain, decision-maker (usually the founder), email through the waterfall, and a verification status. Record the hit rate per provider.
- Score each target with the same fit rules plus intent signals. Keep the top 50.
- Send the first touch manually from your own authenticated domain, 5 to 10 a day: plain text, a personalised first line reviewed by hand, who you are, and an opt-out line. Clay's sequencer is not on the free plan, Instantly and Smartlead are paid, and Brevo and Resend are not for cold mail.
- Log every touch, reply, bounce and opt-out in `events` and `outbound_targets`. Check the suppression list before every send.
- A reply creates a lead with origin outbound through the same ingest.
- Run one experiment: two first-line variants (for example problem-led and sample-offer-led) over 2 x 25 targets. Report with n and say it cannot prove significance.

**Exit gate:** 50 touches logged, reply and bounce tracking works, and inbound and outbound results sit side by side with n shown, including a result of zero replies if that is what happened.

### Phase 7: Analytics, experiments, email lab and hardening

- Write the funnel SQL (section 11), including the outbound queries, and build the Metabase dashboard: funnel, time in stage, source performance, inbound versus outbound, response time, enrichment hit rate by provider, cost per meeting. Show n on every rate.
- Compare GA4, PostHog and your own snippet on the same traffic, and write down where they disagree and why.
- Email lab: check SPF, DKIM and DMARC with MXToolbox, send test mails to Mail-Tester, set up Google Postmaster Tools, and read DMARC reports from a free report service. Write a one-page deliverability audit with fixes.
- Read out the experiment (two first-line variants) with n and a plain statement of what it cannot prove.
- Add monitoring: uptime on the ingest route and worker, Sentry, a dead-letter alert, a daily heartbeat.
- Set up nightly backups and do one restore drill.
- Run the failure drills (section 12) and fix what breaks.
- Optional (about 2 days): add dbt Core models over Postgres with tests, and point Metabase at the marts.

### Phase 8: Packaging and exposure

- Write one README per project: problem, Mermaid architecture diagram, key decisions and trade-offs, metrics with n, and what you would change at scale.
- Record the 90-second Loom demo: form, alert, CRM record, booking and dashboard, then one outbound target.
- Publish a cleaned n8n template with no secrets, and share a Clay table template in the Clay community.
- Complete the HubSpot Academy and Clay University modules (and Trailhead if you did the Salesforce track) and list them on LinkedIn.
- Write the case study post and a LinkedIn post, each with one concrete number and what surprised you.
- Use spare time for slipped tasks and cleanup.

## 7. Scoring rules (starting values, tune them)

Total is capped at 100 and floored at 0: fit up to 70, engagement up to 30. A strong, complete form can reach Hot on submission, which the first version of this plan could not.

**Fit points (cap 70):**

- Best-fit service interest: formulation with your formulas +20, packaging customisation +15, filling client solution +12, label or carton design +8, label stamping +5. These are placeholders: set them by what each service earns per order.
- Each additional service (a bundle): +3, maximum +6
- Brand stage: live +15, pre-launch +8, idea only +2
- Expected volume in a range you serve well: +10
- Timeline: within 3 months +10, 3 to 6 months +5
- Budget signal stated: +5
- Website or Instagram verified and reachable: +5
- Region you can ship to easily: +5
- Fully custom formula requested: not a penalty. Route to Disqualified with the template reply.

**Engagement points (cap 30), decayed by a 14-day half-life:**

- Email opened +1 (capped at +2 total, because Apple Mail Privacy Protection inflates opens)
- Link clicked +4 (capped at +8)
- Services page revisit +4
- Replied +12
- Booked a consultation +20

**Intent signals (counted inside the fit cap of 70):** new store or product launch in the last 60 days +5, active ads or weekly Instagram posting +3, hiring for brand or e-commerce roles +2. Each signal stores an evidence link and expires after 90 days. Outbound targets are scored on fit and signals only, and engagement starts when they reply.

**Formula:**

`engagement(t) = min(30, sum of points_i x 0.5^((t - t_i) / 14 days))`

`total = max(0, min(100, fit + engagement + negatives))`

**Negatives:** bounced or unreachable -20, just exploring with no timeline -5.

**Overrides:** unsubscribed or hard bounce sets tier to Cold regardless of score.

**Tiers with hysteresis:** a lead becomes Hot at 65 or above and leaves Hot only below 55. Warm is 40 up to Hot. Cold is below 40. The Hot alert fires once per entry into Hot (`hot_alerted_at`), so decay never causes repeated alerts or flapping.

Treat all weights as hypotheses. Re-tune with real outcomes and say in the README that they are judgement calls until data supports them.

## 8. LLM qualification

**Input:** form fields plus enriched website text and Instagram bio if available, with email and phone redacted. All user-supplied text is wrapped in delimiters and the prompt tells the model to treat it as data, never instructions.

**Output JSON schema:**

- icp\_fit: high, medium or low
- brand\_stage: idea, pre-launch or live
- likely\_services: list from the five services, or unclear
- wants\_custom\_formula: true or false
- red\_flags: list of short strings
- summary: one sentence
- confidence: 0 to 1

**Rules:**

- JSON only. Validate with a schema library. Temperature 0, pinned model version, stored `prompt_version`.
- On invalid output retry once, then use the rules-only fallback and flag the lead for manual review.
- **Rules-only fallback:** keyword match for custom-formula wording, website reachable, brand stage and volume from the form, mapped to the same schema with confidence 0.
- **Injection guard:** the LLM output is advisory. It can lower or raise `icp_fit`, but it cannot move a lead to Hot alone. The rule-based fit score must agree.

**Validation:** compare `icp_fit` to your blind labels on the held-out set only. Report agreement, kappa and per-label results, look at the misses, adjust the prompt on the dev set, then re-measure on held-out.

## 9. Routing and SLA rules

- **Hot:** instant Telegram alert, auto-reply with the booking link, 30-minute SLA in business hours, escalate at 2 hours.
- **Warm:** enters the nurture drip (marketing consent required), daily digest in Telegram.
- **Cold:** newsletter only if consented, reviewed weekly.
- **Special cases:** an existing client goes to a separate list and is never nurtured as a new lead. A duplicate merges into the existing record and adds an event. A custom-formula request is marked Disqualified and gets a polite template reply explaining what you offer.
- **Service-specific paths:** for services 3 to 5 (filling, label design, stamping) offer a quick quote option alongside the consultation, since a call may be more than these buyers need.

## 10. Nurture sequence (warm leads with marketing consent)

1. Day 0: thanks and what happens next, with the five services in one short list.
2. Day 2: how your existing formulas work and what the client can customise.
3. Day 5: the sample process, timeline and sample policy (free or paid, fee).
4. Day 9: a small case example or answers to common questions.
5. Day 14: a soft check-in with the booking link.

Stop the sequence when the lead replies, books or unsubscribes. Every email has an unsubscribe link and is sent from your own authenticated domain.

## 11. Analytics: queries to write

Time in stage, excluding test data and handling the open last stage:

```sql
SELECT sh.lead_id, sh.stage,
  COALESCE(LEAD(sh.entered_at) OVER (PARTITION BY sh.lead_id ORDER BY sh.entered_at), now())
    - sh.entered_at AS time_in_stage
FROM stage_history sh
JOIN leads l ON l.id = sh.lead_id AND l.is_test = false;
```

Stage-to-stage conversion, counting 'reached at least this stage' so skipped stages do not distort rates:

```sql
WITH lead_max AS (
  SELECT sh.lead_id, MAX(o.ord) AS max_ord
  FROM stage_history sh
  JOIN stage_order o USING (stage)
  JOIN leads l ON l.id = sh.lead_id AND l.is_test = false
  GROUP BY sh.lead_id
)
SELECT o.stage,
  COUNT(*) FILTER (WHERE lm.max_ord >= o.ord) AS reached,
  ROUND(100.0 * COUNT(*) FILTER (WHERE lm.max_ord >= o.ord)
    / NULLIF(LAG(COUNT(*) FILTER (WHERE lm.max_ord >= o.ord)) OVER (ORDER BY o.ord), 0), 1)
    AS pct_of_previous
FROM stage_order o CROSS JOIN lead_max lm
GROUP BY o.stage, o.ord
ORDER BY o.ord;
```

Median time to first response by tier:

```sql
SELECT tier,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY contacted_at - created_at) AS median_response,
  COUNT(*) AS n
FROM leads
WHERE is_test = false AND contacted_at IS NOT NULL
GROUP BY tier;
```

Other queries to write yourself:

- Visitor to lead rate (sessions with `is_bot = false` joined by `anonymous_id`)
- Source to sample-requested and sample-sent rates by first-touch source
- Weekly cohort of leads and how many reached each stage
- Credits per qualified lead from the cost ledger
- First-touch versus last-touch versus linear attribution comparison
- Lost reasons by service and by source (input to the monthly review)
- Enrichment hit rate and credits per verified email, by provider and waterfall step
- Outbound reply, positive-reply and meeting rates by variant, with n
- Cost per meeting booked, inbound versus outbound
- GA4 versus PostHog versus own-snippet sessions per day

Show `n` beside every rate. A rate on a handful of leads is an anecdote, so label it as one.

## 12. Testing and failure drills

**Automated (runs in CI):** unit tests for scoring and decay, dedupe normalisation, the retry backoff schedule, schema validation of LLM output, and a migration apply-on-fresh-database check.

**Manual drills:**

- **Seed data:** a script creating about 300 synthetic leads with a realistic mix across all five services, always `is_test = true`.
- **Idempotency:** send the same form and the same webhook five times, expect one result.
- **Retries:** stop the database, submit leads, restart, confirm they process.
- **Bad input:** oversized payloads, missing fields, HTML in fields, invalid signatures, prompt-injection text in the message field.
- **Spam:** honeypot filled, Turnstile failed, disposable email.
- **LLM failure:** time out the model and confirm the rules-only fallback.
- **CRM limits:** simulate a 429 from HubSpot and confirm backoff.
- **Alert failure:** take Telegram down, confirm the lead is still saved and the alert retries.
- **n8n down:** stop n8n and confirm a hot alert still arrives.
- **Backup:** restore last night's dump onto a fresh database and run the migrations check.
- **Deletion:** run the deletion runbook for one test lead and confirm it is gone from Postgres, HubSpot, Brevo and Clay.

**Added for the queue and outbound work:**

- **Queue:** kill the worker mid-job and confirm the job retries, then lands in the dead-letter queue after the last attempt.
- **Redis down:** stop Redis, submit a lead, and confirm the lead is saved in Postgres and processed once Redis is back.
- **Webhook replay:** replay a Cal.com and a Stripe test event from Webhook.site five times, expect one result.
- **Outbound:** send a test to a bounce address and an opt-out reply, and confirm both reach the suppression list and block the next send.
- **Tracking:** load the site with GA4, PostHog and your snippet and confirm the visit counts agree within a tolerance you state.

## 13. Privacy, compliance and security

- Collect only what you need. Two consent checkboxes (contact, and optional marketing), privacy policy link, and stored consent text version, timestamp and hashed IP.
- India's DPDP Act applies to personal data, so keep a documented way to delete a person's data across every system that holds it. This is not legal advice, so read the current rules or ask someone qualified.
- Cold outreach: use business contact details, identify yourself, include an opt-out, and send manually from your own domain rather than through bulk senders that ban cold email.
- Verify signatures on every webhook (Cal.com, Brevo, HubSpot).
- Row-level security on, service-role key server-side only, Metabase on a read-only role.
- Redact email and phone before LLM calls, and check the free tier's data-use terms.
- Keep API keys out of the repo and out of exported n8n templates.
- Set a retention period for cold and disqualified leads and delete them when it ends.

**Outbound note:** use business contact details from public sources, record the source and date for each target, honour opt-outs at once through the suppression list, and keep personal data out of tools that do not need it. This is not legal advice.

## 14. Risks and how to handle them

- **Low traffic means few real leads.** Develop with test data, report real numbers separately, show n, and do not claim results you do not have.
- **Free tiers change or run out.** Keep each integration behind a small interface so providers can be swapped.
- **Over-building.** If you fall behind, cut in this order: routing simulator, A/B test, attribution comparison, fuzzy dedupe. Never cut tests, monitoring or the README.
- **Always-on hosting.** The alert path is in code so an n8n outage costs only nurture and reminders, not leads.
- **Deliverability.** Without SPF, DKIM and DMARC on your own domain, the instant auto-reply may land in spam.
- **Website dependency.** The form, services page and tracking depend on the separate website build and the final brand name. Build against a placeholder and keep the name in config.
- **Sync loops and conflicting writes.** Field-level ownership between Postgres and HubSpot (section 3) prevents them.

**Added risks for the GTM version:**

- **Credits and row caps run out fast.** Spend Clay credits only on pre-filtered rows and measure hit rate per provider.
- **Free hosts sleep.** A sleeping worker delays or drops webhooks. Ping it, or run it on an always-on machine behind a Cloudflare Tunnel.
- **Tool sprawl.** Every tool needs a job in a phase. Cut Salesforce, dbt and Make first.
- **Tiny outbound sample.** Under 30 contacts, report counts instead of percentages.
- **Free tiers change.** Clay limits, Salesforce Developer Edition signup and Stripe test-mode details can change, so verify them before you build on them.

## 15. Packaging and exposure

- One README per project: problem, Mermaid architecture diagram, key decisions and trade-offs, metrics achieved with n, and what you would change at scale.
- Demo: 90 seconds showing form, alert, CRM record, booking, dashboard and one outbound target.
- A public n8n template with a short write-up of how it works.
- A shared Clay table template, posted in the Clay community.
- A Make version of one workflow, if you built the comparison.
- Case study on your own site's blog, which also helps its search ranking.
- LinkedIn post with one or two real numbers and what surprised you.
- Badges: HubSpot Academy, Clay University and Trailhead modules that match the work.

## 16. Interview questions this project prepares you for

- A webhook fires twice, what happens? (idempotency keys)
- What if the CRM is down when a lead arrives? (queue, retries, dead letters, alerting)
- How would you design lead scoring and know it works? (fit versus engagement, decay, hysteresis, backtesting, blind labels, held-out set)
- How do you handle duplicates? (normalised keys, fuzzy matching, review queue)
- How do you attribute a lead to a channel? (first-touch, last-touch, linear, server-set cookies)
- How do you route a lead from an existing customer? (special-case routing)
- How do you control LLM cost, accuracy and prompt injection? (cost ledger, labelled held-out set, advisory output)
- Which system is the source of truth, and why? (field-level ownership, decision log)
- How do you keep a funnel honest with tiny volume? (n on every rate, test data excluded)

**GTM engineer questions added:**

- How do you order providers in an enrichment waterfall, and what does a verified email cost you? (hit rate per step, credits ledger)
- How do you protect sender reputation on a new domain? (SPF, DKIM, DMARC, low volume, suppression list, plain text)
- How do you know a first-line test worked? (sample size, what n cannot prove)
- Why build a queue yourself when n8n has retries? (critical path in code, glue in n8n)
- How do you reconcile GA4, PostHog and your own numbers? (definitions, bots, consent, cookie lifetime)
- How do you decide what lives in HubSpot and what in Postgres? (system of record, field ownership)

## 17. Definition of done

- [ ] A real form submission creates exactly one scored, tiered lead
- [ ] A strong complete test lead reaches Hot on submission
- [ ] Retries and the dead-letter queue verified with drills (worker kill, Redis down, database down), and a dead-letter job triggers a Telegram alert
- [ ] LLM accuracy measured on a held-out set and written down
- [ ] Enrichment hit rate and credits per verified email reported by provider
- [ ] Hot-lead alert, Mark contacted button and SLA reminder working, and still working with n8n stopped
- [ ] Cal.com booking updates the stage and a Stripe test payment moves a lead to Won
- [ ] Reply stops the drip
- [ ] The marketing drip sends only to leads with marketing consent
- [ ] HubSpot sync works, including a rate-limit case and no sync loops
- [ ] Every webhook rejects an invalid signature
- [ ] 50 outbound targets contacted with every touch, reply, bounce and opt-out logged, and the suppression list blocks repeat sends
- [ ] Deliverability audit written (SPF, DKIM, DMARC, spam-test score)
- [ ] One experiment read out with n and a statement of what it cannot prove
- [ ] GA4, PostHog and own-snippet numbers compared and the differences explained
- [ ] A deletion request removes a lead from Postgres, HubSpot, Brevo or Resend, and Clay
- [ ] Backup restores onto a fresh database
- [ ] Unit tests for scoring and dedupe pass in CI
- [ ] Dashboard shows all metrics with test data excluded, inbound and outbound side by side, and n on every rate
- [ ] READMEs, diagram, demo video, n8n template and Clay table template published
- [ ] One honest paragraph on limits and what the numbers do not prove

## 18. Stretch goals

- Optional, about 3 days: Salesforce Developer Edition mirror with a custom object, a Flow, a validation rule, a SOQL report and Trailhead badges
- Optional, about 2 days: dbt Core models and tests over Postgres, with Metabase on the marts
- Optional, about 1 day: rebuild one workflow in Make to compare with n8n
- Routing simulator for a three-person team with round-robin, weighted and account-based rules, run on 1,000 synthetic leads
- Attribution comparison across the serum site and bodilicious.in
- A/B test of two versions of the quote form
- Inbox-wide reply detection into the events table
- Monthly lost-reason review dashboard with suggested weight changes
