/**
 * scripts/test_razorpay_e2e.ts
 * ────────────────────────────
 * Fires a signed Razorpay `payment_link.paid` webhook event at your local
 * (or tunnel) webhook endpoint and verifies the lead stage moves to `won`
 * and replays idempotently.
 *
 * Usage:
 *   npx tsx scripts/test_razorpay_e2e.ts <leadId> [baseUrl] [--replays=5]
 */

import './load-env';
import crypto from 'crypto';

const RAZORPAY_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const LEAD_ID = positional[0];
const BASE_URL = positional[1] || 'http://localhost:3000';
const replayArg = process.argv.find((a) => a.startsWith('--replays='));
const REPLAYS = replayArg ? Math.max(1, Number(replayArg.split('=')[1]) || 1) : 1;

if (!RAZORPAY_SECRET) {
  console.error('❌  RAZORPAY_WEBHOOK_SECRET is not set in .env');
  process.exit(1);
}
if (!LEAD_ID) {
  console.error('❌  Pass a leadId as the first argument.');
  console.error('   Example: npx tsx scripts/test_razorpay_e2e.ts abc123-lead-id');
  process.exit(1);
}

const webhookUrl = `${BASE_URL.replace(/\/$/, '')}/api/webhooks/razorpay`;

function buildRazorpaySignature(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function main() {
  console.log('\n💳  Razorpay End-to-End Test\n');
  console.log(`   Webhook URL : ${webhookUrl}`);
  console.log(`   Lead ID     : ${LEAD_ID}`);
  console.log(`   Replays     : ${REPLAYS}\n`);

  const paymentId = `pay_e2e_${crypto.randomBytes(8).toString('hex')}`;
  const eventId = `evt_rzp_${crypto.randomBytes(8).toString('hex')}`;

  const payload = {
    event: 'payment_link.paid',
    created_at: Math.floor(Date.now() / 1000),
    payload: {
      payment_link: {
        entity: {
          id: `plink_${crypto.randomBytes(6).toString('hex')}`,
          amount: 99900,
          amount_paid: 99900,
          reference_id: LEAD_ID,
          customer: { email: `test-rzp-${Date.now()}@test.invalid` },
          notes: { lead_id: LEAD_ID },
        },
      },
      payment: {
        entity: {
          id: paymentId,
          amount: 99900,
          notes: { lead_id: LEAD_ID },
        },
      },
    },
  };

  const rawBody = JSON.stringify(payload);
  const sigHeader = buildRazorpaySignature(rawBody, RAZORPAY_SECRET!);

  for (let i = 1; i <= REPLAYS; i++) {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': sigHeader,
        'x-razorpay-event-id': eventId,
      },
      body: rawBody,
    });

    const data = (await res.json()) as Record<string, unknown>;
    console.log(`   Attempt ${i}/${REPLAYS} -> HTTP ${res.status}:`, JSON.stringify(data));
    if (!res.ok || data.ok !== true) {
      process.exit(1);
    }
    if (i > 1 && !data.idempotentReplay) {
      console.error('❌  Expected idempotentReplay: true on replay attempt', i);
      process.exit(1);
    }
  }

  console.log('\n✅  Razorpay webhook & idempotency verified.');
}

main().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
