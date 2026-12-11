/**
 * scripts/verify_live_services.ts
 * ────────────────────────────────
 * Smoke-tests all live third-party integrations with real credentials and
 * reports a pass/fail table. Run this after filling .env to confirm everything
 * is wired before going live.
 *
 * Usage:
 *   npx tsx scripts/verify_live_services.ts
 *
 * What is checked:
 *   ✓ Telegram  — getMe + sends a test ping to TELEGRAM_CHAT_ID
 *   ✓ HubSpot   — lists one contact to validate token
 *   ✓ Brevo     — calls /account to validate API key
 *   ✓ Gemini    — single qualification call with mock lead
 *   ✓ Clay      — sends a ping to CLAY_WEBHOOK_URL
 *   ✓ Apollo    — /v1/auth/health endpoint
 *   ✓ Postgres  — SELECT 1
 *   ✓ Redis     — PING
 */

import './load-env';

interface Check {
  name: string;
  fn: () => Promise<string>;
}

function fetchT(url: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

const checks: Check[] = [
  {
    name: 'Postgres',
    fn: async () => {
      const { Pool } = await import('pg');
      const pool = new Pool({ connectionString: process.env.DATABASE_URL });
      const res = await pool.query('SELECT 1 AS ok');
      await pool.end();
      return res.rows[0]?.ok === 1 ? 'connected' : 'query returned unexpected result';
    },
  },
  {
    name: 'Redis',
    fn: async () => {
      const redis = await import('ioredis');
      const client = new redis.default(process.env.REDIS_URL || 'redis://localhost:6379');
      const pong = await client.ping();
      await client.quit();
      return pong === 'PONG' ? 'connected' : `unexpected: ${pong}`;
    },
  },
  {
    name: 'Telegram Bot',
    fn: async () => {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) return 'SKIP — TELEGRAM_BOT_TOKEN not set';
      const res = await fetchT(`https://api.telegram.org/bot${token}/getMe`);
      const data = await res.json() as { ok: boolean; result?: { username?: string } };
      if (!data.ok) return `FAIL — ${JSON.stringify(data)}`;
      const chatId = process.env.TELEGRAM_CHAT_ID;
      if (chatId) {
        await fetchT(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: '✅ Pipette verify_live_services ping — Telegram OK' }),
        });
      }
      return `OK — @${data.result?.username}${chatId ? ' (ping sent)' : ' (TELEGRAM_CHAT_ID not set)'}`;
    },
  },
  {
    name: 'HubSpot',
    fn: async () => {
      const token = process.env.HUBSPOT_ACCESS_TOKEN;
      if (!token) return 'SKIP — HUBSPOT_ACCESS_TOKEN not set';
      const res = await fetchT('https://api.hubapi.com/crm/v3/objects/contacts?limit=1', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return `FAIL — HTTP ${res.status}`;
      const data = await res.json() as { results?: unknown[] };
      return `OK — ${data.results?.length ?? 0} contact(s) visible`;
    },
  },
  {
    name: 'Brevo',
    fn: async () => {
      const key = process.env.BREVO_API_KEY;
      if (!key) return 'SKIP — BREVO_API_KEY not set';
      const res = await fetchT('https://api.brevo.com/v3/account', {
        headers: { 'api-key': key },
      });
      if (!res.ok) return `FAIL — HTTP ${res.status}`;
      const data = await res.json() as { email?: string; plan?: Array<{ type?: string }> };
      return `OK — ${data.email} (plan: ${data.plan?.[0]?.type ?? 'unknown'})`;
    },
  },
  {
    name: 'Gemini LLM',
    fn: async () => {
      const key = process.env.GEMINI_API_KEY;
      const model = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
      if (!key) return 'SKIP — GEMINI_API_KEY not set';
      const res = await fetchT(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Reply with only: OK' }] }],
            generationConfig: { maxOutputTokens: 20 },
          }),
        },
        15_000
      );
      if (!res.ok) return `FAIL — HTTP ${res.status}: ${await res.text()}`;
      const data = await res.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      return `OK — model ${model} responded: "${text}"`;
    },
  },
  {
    name: 'Apollo',
    fn: async () => {
      const key = process.env.APOLLO_API_KEY;
      if (!key) return 'SKIP — APOLLO_API_KEY not set';
      const res = await fetchT('https://api.apollo.io/api/v1/auth/health', {
        method: 'GET',
        headers: { 'x-api-key': key },
      });
      if (!res.ok) return `FAIL — HTTP ${res.status}`;
      const data = await res.json() as { healthy?: boolean; is_logged_in?: boolean };
      return data.healthy ? 'OK — healthy & logged in' : `OK — ${JSON.stringify(data)}`;
    },
  },
  {
    name: 'Clay Webhook',
    fn: async () => {
      const url = process.env.CLAY_WEBHOOK_URL;
      if (!url) return 'SKIP — CLAY_WEBHOOK_URL not set';
      const res = await fetchT(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ _ping: true, timestamp: new Date().toISOString() }),
      });
      return res.ok ? `OK — HTTP ${res.status}` : `FAIL — HTTP ${res.status}`;
    },
  },
];

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const RESET = '\x1b[0m';

async function main() {
  console.log('\n🔎  Pipette GTM — Live Services Verification\n');
  console.log(`   Time (IST): ${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'medium' }).format(new Date())}\n`);

  const rows: Array<{ name: string; status: string; detail: string }> = [];

  for (const check of checks) {
    process.stdout.write(`   Checking ${check.name.padEnd(15, '.')} `);
    try {
      const detail = await check.fn();
      const isSkip = detail.startsWith('SKIP');
      const isFail = detail.startsWith('FAIL');
      const status = isSkip ? 'SKIP' : isFail ? 'FAIL' : 'PASS';
      const color = isSkip ? YELLOW : isFail ? RED : GREEN;
      console.log(`${color}${status}${RESET}  ${detail}`);
      rows.push({ name: check.name, status, detail });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.log(`${RED}ERR ${RESET}  ${detail}`);
      rows.push({ name: check.name, status: 'ERR', detail });
    }
  }

  const passed = rows.filter((r) => r.status === 'PASS').length;
  const failed = rows.filter((r) => r.status === 'FAIL' || r.status === 'ERR').length;
  const skipped = rows.filter((r) => r.status === 'SKIP').length;

  console.log(`\n────────────────────────────────────────`);
  console.log(`  ${GREEN}${passed} PASS${RESET}  |  ${RED}${failed} FAIL${RESET}  |  ${YELLOW}${skipped} SKIP${RESET}`);
  console.log(`────────────────────────────────────────\n`);

  if (skipped > 0) {
    console.log('⚠️   SKIPPED checks mean the env key is not set. Fill .env and re-run.\n');
  }
  if (failed > 0) {
    console.log('❌  One or more checks FAILED. Fix the credentials and re-run.\n');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('❌  Fatal:', err);
  process.exit(1);
});
