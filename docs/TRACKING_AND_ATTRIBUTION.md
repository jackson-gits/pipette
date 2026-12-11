# Tracking & Attribution Reconciliation

## Source of Truth
Our first-party server-side tracking (`src/middleware.ts`, `src/components/TrackingBeacon.tsx`, `POST /api/session`, and Postgres `sessions` table) is the **source of truth** for visitor-to-lead conversion and multi-touch attribution. Google Tag Manager (`NEXT_PUBLIC_GTM_ID`), GA4 (`NEXT_PUBLIC_GA4_ID`), and PostHog (`NEXT_PUBLIC_POSTHOG_KEY`) act as industry-standard comparison layers.

## Cookies & Attribution Models
- `pipette_anon_id` (365d): Server-issued UUID stored in a first-party cookie.
- `pipette_first_touch` (365d): Captures initial `utm_source`, `utm_medium`, `utm_campaign`, `referrer`, `landing_page`, and UTC timestamp. Never overwritten on subsequent visits.
- `pipette_last_touch` (90d): Updated whenever a visit arrives with new UTM parameters.
- **Revisit scoring:** Non-bot visits to `/` or `/services` by an already-known `anonymous_id` log a daily idempotent `services_revisit` event (+4 engagement points, 14-day half-life).

## Why Numbers Disagree Across Own Snippet, GA4, and PostHog
| Factor | Own Snippet (Postgres) | GA4 | PostHog |
| --- | --- | --- | --- |
| Ad blockers / script blockers | Immune for middleware cookies; beacon may still be blocked if `/api/session` is not first-party | Often blocked by uBlock / Brave / Safari ITP (~15–30% undercount) | Blocked unless proxied through reverse proxy |
| Bot filtering | Explicit regex on `User-Agent` (`is_bot = true` kept for audit) | Google IAB bot list (excludes silently) | Configurable bot list |
| Session timeout | Daily / visit-based `sessions` rows joined by `anonymous_id` | 30-minute inactivity window + midnight split | 30-minute inactivity window |
| Cookie lifetime | First-party server cookie (365d) | Client `document.cookie` capped at 7d on Safari ITP | Client `localStorage` / cookie |

Use `/admin/analytics` (`Own-Snippet Sessions / Day`) alongside GA4 and PostHog daily session reports to document variance on identical test visits.
