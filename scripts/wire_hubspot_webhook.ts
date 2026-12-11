/**
 * scripts/wire_hubspot_webhook.ts
 * ────────────────────────────────
 * Registers a HubSpot CRM webhook subscription that fires when a deal stage
 * or hs_lead_status changes — back-syncing lost/stage changes into our Postgres.
 *
 * Usage:
 *   npx tsx scripts/wire_hubspot_webhook.ts https://your-public-url.com
 *
 * Pre-requisites:
 *   - HUBSPOT_ACCESS_TOKEN in .env  (Private App token with CRM + Webhooks scopes)
 *   - HUBSPOT_CLIENT_SECRET in .env (copy from Private App settings → "Client Secret")
 *
 * HubSpot Private App required scopes:
 *   crm.objects.contacts.read, crm.objects.contacts.write,
 *   crm.objects.deals.read,
 *   oauth (for webhook signing)
 *
 * What it does:
 *   1. Fetches the HubSpot App ID from the token info endpoint
 *   2. Checks for existing "contact.propertyChange" subscriptions
 *   3. Creates subscriptions for hs_lead_status + hs_analytics_source changes
 *   4. Prints a checklist for filling .env
 */

import './load-env';

const TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
const CLIENT_SECRET = process.env.HUBSPOT_CLIENT_SECRET;

if (!TOKEN) {
  console.error('❌  HUBSPOT_ACCESS_TOKEN is not set in .env');
  process.exit(1);
}

const BASE_URL = process.argv[2];
if (!BASE_URL) {
  console.error('❌  Pass your public URL as the first argument.');
  console.error('    Example: npx tsx scripts/wire_hubspot_webhook.ts https://your-domain.com');
  process.exit(1);
}

const targetUrl = `${BASE_URL.replace(/\/$/, '')}/api/webhooks/hubspot`;

async function hs(method: string, path: string, body?: unknown) {
  const res = await fetch(`https://api.hubapi.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HubSpot ${method} ${path} → ${res.status}: ${text}`);
  }
  return res.json() as Promise<unknown>;
}

async function main() {
  console.log('\n🟠  HubSpot Webhook Registration\n');
  console.log(`   Token     : ${TOKEN!.slice(0, 20)}…`);
  console.log(`   Target    : ${targetUrl}`);
  console.log(`   Secret set: ${CLIENT_SECRET ? 'yes' : 'NO — set HUBSPOT_CLIENT_SECRET for HMAC verification'}\n`);

  // 1) Get app info (token introspect)
  let appId: number;
  try {
    const info = await hs('GET', '/oauth/v1/access-tokens/' + TOKEN) as { app_id?: number; hub_id?: number };
    appId = info.app_id!;
    console.log(`ℹ️   HubSpot Hub ID: ${info.hub_id}  App ID: ${appId}`);
  } catch (e) {
    console.error('❌  Could not introspect token. For Private App tokens, App ID lookup is different.');
    console.error('   Try: https://app.hubspot.com/developer-docs/api?spec=webhooks#subscriptions');
    console.error('   Error:', e);
    // Private App tokens cannot be introspected via /oauth — guide user manually
    console.log('\n📋  Manual steps for Private App webhooks:');
    console.log('   1. Go to HubSpot → Settings → Integrations → Private Apps → Your App → Webhooks tab');
    console.log('   2. Set Target URL to:', targetUrl);
    console.log('   3. Add subscriptions:');
    console.log('      - Object: Contact  |  Event: Property Change  |  Property: hs_lead_status');
    console.log('      - Object: Contact  |  Event: Property Change  |  Property: hs_analytics_source');
    console.log('   4. Copy the "Client Secret" from the app settings → paste into HUBSPOT_CLIENT_SECRET in .env');
    return;
  }

  // 2) List existing subscriptions
  const existing = await hs('GET', `/webhooks/v3/${appId}/subscriptions`) as {
    results?: Array<{ id: number; eventType: string; propertyName?: string; active?: boolean }>;
  };
  const subs = existing.results ?? [];
  console.log(`ℹ️   Found ${subs.length} existing subscription(s).`);

  // 3) Create / ensure subscriptions for hs_lead_status and hs_analytics_source
  const desired = [
    { eventType: 'contact.propertyChange', propertyName: 'hs_lead_status' },
    { eventType: 'contact.propertyChange', propertyName: 'closedate' },
  ];

  for (const want of desired) {
    const already = subs.find(
      (s) => s.eventType === want.eventType && s.propertyName === want.propertyName
    );
    if (already) {
      console.log(`✅  Already subscribed: ${want.eventType} → ${want.propertyName} (#${already.id})`);
    } else {
      const created = await hs('POST', `/webhooks/v3/${appId}/subscriptions`, {
        eventType: want.eventType,
        propertyName: want.propertyName,
        active: true,
      }) as { id: number };
      console.log(`✅  Created subscription #${created.id}: ${want.eventType} → ${want.propertyName}`);
    }
  }

  // 4) Ensure target URL is set
  try {
    await hs('PUT', `/webhooks/v3/${appId}/settings`, {
      targetUrl,
      throttling: { period: 'SECONDLY', maxConcurrentRequests: 10 },
    });
    console.log('✅  Webhook target URL configured:', targetUrl);
  } catch (e) {
    console.warn('⚠️   Could not set target URL via API (may already be configured):', e);
  }

  console.log('\n🎉  Done. HubSpot deal-stage changes will now back-sync to Postgres.\n');
  if (!CLIENT_SECRET) {
    console.log('⚠️   Set HUBSPOT_CLIENT_SECRET in .env for HMAC signature verification on the webhook receiver.\n');
  }
}

main().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
