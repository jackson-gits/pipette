/**
 * scripts/setup_brevo_webhooks.ts
 * ────────────────────────────────
 * Registers open / click / bounce / unsubscribe Brevo transactional webhook events
 * pointing to POST /api/webhooks/brevo on your production or tunnel URL.
 *
 * Usage:
 *   npx tsx scripts/setup_brevo_webhooks.ts https://your-public-url.com
 *
 * Pre-requisites:
 *   - BREVO_API_KEY set in .env
 *
 * Note: Brevo free tier supports one webhook URL per event type.
 *       Running this script again will update the existing webhook.
 */

import './load-env';

const BREVO_API_KEY = process.env.BREVO_API_KEY;
if (!BREVO_API_KEY) {
  console.error('❌  BREVO_API_KEY is not set in .env');
  process.exit(1);
}

const BASE_URL = process.argv[2];
if (!BASE_URL) {
  console.error('❌  Pass your public URL as the first argument.');
  console.error('    Example: npx tsx scripts/setup_brevo_webhooks.ts https://your-domain.com');
  process.exit(1);
}

const webhookUrl = `${BASE_URL.replace(/\/$/, '')}/api/webhooks/brevo`;

const TRANSACTIONAL_EVENTS = [
  'delivered',
  'hardBounce',
  'softBounce',
  'blocked',
  'spam',
  'unsubscribed',
  'opened',
  'click',
  'invalid',
  'deferred',
] as const;

async function brevo(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) {
  const res = await fetch(`https://api.brevo.com/v3${path}`, {
    method,
    headers: {
      'api-key': BREVO_API_KEY!,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok && res.status !== 204) {
    const text = await res.text();
    throw new Error(`Brevo ${method} ${path} → ${res.status}: ${text}`);
  }
  return res.status === 204 ? null : res.json();
}

async function main() {
  console.log('\n📧  Brevo Webhook Registration\n');
  console.log(`   API key   : ${BREVO_API_KEY!.slice(0, 20)}…`);
  console.log(`   Webhook   : ${webhookUrl}\n`);

  // List existing webhooks (Brevo returns 400 document_not_found when none exist)
  let existingWebhooks: Array<{ id: number; url: string; events: string[] }> = [];
  try {
    const existing = await brevo('GET', '/webhooks?type=transactional') as {
      webhooks?: Array<{ id: number; url: string; events: string[] }>;
    };
    existingWebhooks = existing.webhooks ?? [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('document_not_found')) throw err;
  }
  console.log(`ℹ️   Found ${existingWebhooks.length} existing webhook(s).`);

  // Check if our URL is already registered
  const ours = existingWebhooks.find((w) => w.url === webhookUrl);

  if (ours) {
    // Update in-place to ensure all events are covered
    const updated = await brevo('PUT', `/webhooks/${ours.id}`, {
      url: webhookUrl,
      description: 'Pipette GTM Pipeline — transactional events',
      events: [...TRANSACTIONAL_EVENTS],
      type: 'transactional',
    });
    console.log(`✅  Updated existing webhook #${ours.id}:`, updated);
  } else {
    // Create new webhook
    const created = await brevo('POST', '/webhooks', {
      url: webhookUrl,
      description: 'Pipette GTM Pipeline — transactional events',
      events: [...TRANSACTIONAL_EVENTS],
      type: 'transactional',
    });
    console.log('✅  Created transactional webhook:', created);
  }

  // List marketing webhooks too (for unsubscribe sync)
  const marketing = existingWebhooks.filter((w) => w.url !== webhookUrl);
  if (marketing.length > 0) {
    console.log('\nℹ️   Other existing webhooks (not modified):');
    marketing.forEach((w) => console.log(`   #${w.id}: ${w.url} [${w.events.join(', ')}]`));
  }

  console.log('\n🎉  Done. Brevo email events (open/click/bounce/unsubscribe) are now wired.\n');
  console.log('⚠️   Next step: Set BREVO_WEBHOOK_SECRET in .env and re-run if you want HMAC verification.');
  console.log('    Then update POST /api/webhooks/brevo to enforce it.\n');
}

main().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
