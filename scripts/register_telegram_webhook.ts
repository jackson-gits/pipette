/**
 * scripts/register_telegram_webhook.ts
 * ─────────────────────────────────────
 * One-shot script to register (or update) the Telegram bot webhook.
 *
 * Usage:
 *   npx tsx scripts/register_telegram_webhook.ts https://your-tunnel.ngrok.io
 *
 * Pre-requisites:
 *   - TELEGRAM_BOT_TOKEN set in .env
 *   - TELEGRAM_WEBHOOK_SECRET set in .env (any random hex string)
 *   - Your Next.js app accessible at the given public URL (ngrok / Cloudflare Tunnel)
 *
 * What it does:
 *   1. Calls setWebhook with allowed_updates = ["message","callback_query"]
 *   2. Calls getWebhookInfo to confirm registration
 *   3. Sends a test message to TELEGRAM_CHAT_ID to prove the bot token works
 */

import './load-env';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;

if (!TOKEN) {
  console.error('❌  TELEGRAM_BOT_TOKEN is not set in .env');
  process.exit(1);
}

const BASE_URL = process.argv[2];
if (!BASE_URL) {
  console.error('❌  Pass your public tunnel URL as the first argument.');
  console.error('    Example: npx tsx scripts/register_telegram_webhook.ts https://xxxx.ngrok.io');
  process.exit(1);
}

const webhookUrl = `${BASE_URL.replace(/\/$/, '')}/api/webhooks/telegram`;

async function tg(method: string, body: Record<string, unknown> = {}) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json() as { ok: boolean; result?: unknown; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method} failed: ${json.description}`);
  return json.result;
}

async function main() {
  console.log('\n🤖  Telegram Webhook Registration\n');
  console.log(`   Bot token : ${TOKEN!.slice(0, 10)}…`);
  console.log(`   Chat ID   : ${CHAT_ID || '(not set — test message will be skipped)'}`);
  console.log(`   Webhook   : ${webhookUrl}`);
  console.log(`   Secret    : ${SECRET ? SECRET.slice(0, 8) + '…' : '(not set — will be insecure!)'}\n`);

  // 1) Register webhook
  const setResult = await tg('setWebhook', {
    url: webhookUrl,
    secret_token: SECRET || undefined,
    allowed_updates: ['message', 'callback_query'],
    max_connections: 20,
  });
  console.log('✅  setWebhook:', setResult);

  // 2) Confirm
  const info = await tg('getWebhookInfo') as { url?: string; pending_update_count?: number };
  console.log('ℹ️   Webhook URL confirmed:', info.url);
  console.log('ℹ️   Pending updates:', info.pending_update_count ?? 0);

  // 3) Optional smoke-test message
  if (CHAT_ID) {
    await tg('sendMessage', {
      chat_id: CHAT_ID,
      text: `✅ Pipette bot webhook registered.\nWebhook: ${webhookUrl}\nTime (IST): ${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'medium' }).format(new Date())}`,
      parse_mode: 'HTML',
    });
    console.log('✅  Test message sent to chat', CHAT_ID);
  }

  console.log('\n🎉  Done. Hot-lead alerts and SLA reminders are now live.\n');
}

main().catch((err) => {
  console.error('❌', err);
  process.exit(1);
});
