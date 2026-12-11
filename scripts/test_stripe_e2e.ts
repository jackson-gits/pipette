/**
 * scripts/test_stripe_e2e.ts
 * ──────────────────────────
 * Fires a mock Stripe `checkout.session.completed` event at your local
 * (or tunnel) webhook endpoint and verifies the lead stage moves to `won`.
 *
 * Usage:
 *   # Local (server must be running on port 3000):
 *   npx tsx scripts/test_stripe_e2e.ts <leadId> [baseUrl]
 *
 *   # Against tunnel:
 *   npx tsx scripts/test_stripe_e2e.ts <leadId> https://xxxx.ngrok.io
 *
 * Pre-requisites:
 *   - STRIPE_WEBHOOK_SECRET set in .env
 *   - A lead with the given leadId must exist in the DB
 *   - A Stripe test mode checkout.session object with metadata.lead_id set
 *
 * Note: This script computes a valid Stripe-Signature header using your
 *       STRIPE_WEBHOOK_SECRET so the signature check in route.ts passes.
 */

import './load-env';
import crypto from 'crypto';

const STRIPE_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
const LEAD_ID = process.argv[2];
const BASE_URL = process.argv[3] || 'http://localhost:3000';

if (!STRIPE_SECRET) {
  console.error('❌  STRIPE_WEBHOOK_SECRET is not set in .env');
  console.error('   Get it from Stripe Dashboard → Developers → Webhooks → "Add local listener"');
  console.error('   For test mode: stripe listen --forward-to localhost:3000/api/webhooks/stripe');
  process.exit(1);
}
if (!LEAD_ID) {
  console.error('❌  Pass a leadId as the first argument.');
  console.error('   Example: npx tsx scripts/test_stripe_e2e.ts abc123-lead-id');
  process.exit(1);
}

const webhookUrl = `${BASE_URL.replace(/\/$/, '')}/api/webhooks/stripe`;

function buildStripeSignature(rawBody: string, secret: string): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const signedPayload = `${timestamp}.${rawBody}`;
  const signature = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

async function main() {
  console.log('\n💳  Stripe End-to-End Test\n');
  console.log(`   Webhook URL : ${webhookUrl}`);
  console.log(`   Lead ID     : ${LEAD_ID}`);
  console.log(`   Secret      : ${STRIPE_SECRET!.slice(0, 10)}…\n`);

  const eventId = `evt_test_${crypto.randomBytes(8).toString('hex')}`;
  const sessionId = `cs_test_${crypto.randomBytes(8).toString('hex')}`;

  const event = {
    id: eventId,
    object: 'event',
    type: 'checkout.session.completed',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: sessionId,
        object: 'checkout.session',
        amount_total: 99900, // ₹999 in paise
        currency: 'inr',
        payment_status: 'paid',
        status: 'complete',
        metadata: {
          lead_id: LEAD_ID,
        },
        customer_details: {
          email: `test-stripe-${Date.now()}@test.invalid`,
          name: 'E2E Test User',
        },
      },
    },
    livemode: false,
  };

  const rawBody = JSON.stringify(event);
  const sigHeader = buildStripeSignature(rawBody, STRIPE_SECRET!);

  console.log(`📤  Sending event: ${eventId} (session: ${sessionId})`);

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'stripe-signature': sigHeader,
    },
    body: rawBody,
  });

  const data = await res.json() as Record<string, unknown>;
  console.log(`\n📥  Response: HTTP ${res.status}`);
  console.log('   Body:', JSON.stringify(data, null, 2));

  if (res.ok && data.ok === true) {
    console.log('\n✅  SUCCESS — lead stage should now be "won" in the DB.');
    console.log('   Check: SELECT status FROM leads WHERE id = \'', LEAD_ID, '\'');
    console.log('\n🔁  To test idempotency: run this script again with the same leadId.');
    console.log('   The second call should return { ok: true, idempotentReplay: true }\n');
  } else if (res.status === 401) {
    console.error('\n❌  SIGNATURE MISMATCH — ensure STRIPE_WEBHOOK_SECRET matches your Stripe dashboard.\n');
  } else {
    console.error('\n❌  Unexpected response. Check server logs.\n');
  }
}

main().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
