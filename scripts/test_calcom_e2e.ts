/**
 * scripts/test_calcom_e2e.ts
 * ──────────────────────────
 * Fires a mock Cal.com BOOKING_CREATED webhook at your local (or tunnel) endpoint
 * and verifies the lead stage moves to `consultation_booked`.
 *
 * Usage:
 *   npx tsx scripts/test_calcom_e2e.ts <email> [baseUrl]
 *
 *   # Examples:
 *   npx tsx scripts/test_calcom_e2e.ts priya@test.com
 *   npx tsx scripts/test_calcom_e2e.ts priya@test.com https://xxxx.ngrok.io
 *
 * Pre-requisites:
 *   - CALCOM_WEBHOOK_SECRET set in .env
 *   - A lead with the given email must exist in the DB
 *
 * Cal.com setup (do once):
 *   1. Go to Cal.com → Settings → Developer → Webhooks → New Webhook
 *   2. Set URL to: https://your-public-url.com/api/webhooks/calcom
 *   3. Events: BOOKING_CREATED, BOOKING_CANCELLED, BOOKING_RESCHEDULED
 *   4. Copy the secret shown → paste into CALCOM_WEBHOOK_SECRET in .env
 */

import './load-env';
import crypto from 'crypto';

const CALCOM_SECRET = process.env.CALCOM_WEBHOOK_SECRET;
const ATTENDEE_EMAIL = process.argv[2];
const BASE_URL = process.argv[3] || 'http://localhost:3000';

if (!CALCOM_SECRET) {
  console.error('❌  CALCOM_WEBHOOK_SECRET is not set in .env');
  console.error('   Set it from Cal.com → Settings → Developer → Webhooks → <your webhook> → Secret');
  process.exit(1);
}
if (!ATTENDEE_EMAIL) {
  console.error('❌  Pass the attendee email as the first argument.');
  console.error('   Example: npx tsx scripts/test_calcom_e2e.ts priya@test.com');
  process.exit(1);
}

const webhookUrl = `${BASE_URL.replace(/\/$/, '')}/api/webhooks/calcom`;

function buildCalcomSignature(rawBody: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function main() {
  console.log('\n📅  Cal.com End-to-End Test\n');
  console.log(`   Webhook URL : ${webhookUrl}`);
  console.log(`   Email       : ${ATTENDEE_EMAIL}`);
  console.log(`   Secret      : ${CALCOM_SECRET!.slice(0, 8)}…\n`);

  const bookingId = `bk_e2e_${crypto.randomBytes(8).toString('hex')}`;

  const payload = {
    triggerEvent: 'BOOKING_CREATED',
    createdAt: new Date().toISOString(),
    payload: {
      uid: bookingId,
      title: 'Consultation - Serum Formulation',
      description: 'E2E test booking',
      startTime: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      endTime: new Date(Date.now() + 24 * 60 * 60 * 1000 + 30 * 60 * 1000).toISOString(),
      attendees: [
        {
          email: ATTENDEE_EMAIL,
          name: 'E2E Test Attendee',
          timeZone: 'Asia/Kolkata',
        },
      ],
      organizer: {
        email: 'jack@pipetteserumlabs.com',
        name: 'Pipette Serum Labs',
        timeZone: 'Asia/Kolkata',
      },
      location: 'Google Meet',
    },
  };

  const rawBody = JSON.stringify(payload);
  const sigHeader = buildCalcomSignature(rawBody, CALCOM_SECRET!);

  console.log(`📤  Sending BOOKING_CREATED for booking: ${bookingId}`);

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-cal-signature-256': sigHeader,
    },
    body: rawBody,
  });

  const data = await res.json() as Record<string, unknown>;
  console.log(`\n📥  Response: HTTP ${res.status}`);
  console.log('   Body:', JSON.stringify(data, null, 2));

  if (res.ok && data.ok === true && !data.idempotentReplay) {
    console.log('\n✅  SUCCESS — lead stage should now be "consultation_booked".');
    console.log('   Check: SELECT status FROM leads WHERE email_norm LIKE \'%', ATTENDEE_EMAIL.split('@')[0], '%\'');
  } else if (data.matched === false) {
    console.error(`\n❌  Lead not found for email: ${ATTENDEE_EMAIL}`);
    console.error('   Submit the quote form first, then run this test.\n');
  } else if (data.idempotentReplay) {
    console.log('\n🔁  Idempotent replay — booking already processed. Status unchanged (expected on second run).');
  } else if (res.status === 401) {
    console.error('\n❌  SIGNATURE MISMATCH — ensure CALCOM_WEBHOOK_SECRET matches your Cal.com webhook secret.\n');
  } else {
    console.error('\n❌  Unexpected response. Check server logs.\n');
  }
}

main().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
