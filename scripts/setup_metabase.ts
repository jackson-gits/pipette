/**
 * Automated Metabase Postgres (metabase_ro) connection + Funnel Dashboard provisioner.
 * Usage: METABASE_EMAIL=you@example.com METABASE_PASSWORD=... npx tsx scripts/setup_metabase.ts
 */
import fs from 'fs';
import path from 'path';

const BASE = process.env.METABASE_URL || 'http://localhost:3002';

async function mbFetch(pathUrl: string, token?: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${pathUrl}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-Metabase-Session': token } : {}),
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Metabase ${pathUrl} HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : {};
}

async function main() {
  const username = process.env.METABASE_EMAIL;
  const password = process.env.METABASE_PASSWORD;
  if (!username || !password) {
    console.log('Set METABASE_EMAIL and METABASE_PASSWORD to auto-provision Metabase cards.');
    console.log('Manual connection details: host=postgres port=5432 db=pipette_gtm user=metabase_ro pass=metabase_ro_pass');
    process.exit(0);
  }

  const session = (await mbFetch('/api/session', undefined, {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })) as { id: string };
  const token = session.id;

  const dbs = (await mbFetch('/api/database', token)) as { data?: Array<{ id: number; name: string }> };
  let dbId = dbs.data?.find((d) => d.name === 'Pipette GTM (Read-Only)')?.id;
  if (!dbId) {
    const created = (await mbFetch('/api/database', token, {
      method: 'POST',
      body: JSON.stringify({
        engine: 'postgres',
        name: 'Pipette GTM (Read-Only)',
        details: {
          host: 'postgres',
          port: 5432,
          dbname: 'pipette_gtm',
          user: 'metabase_ro',
          password: 'metabase_ro_pass',
          ssl: false,
        },
      }),
    })) as { id: number };
    dbId = created.id;
    console.log('Created Metabase DB connection:', dbId);
  }

  const dash = (await mbFetch('/api/dashboard', token, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Serum GTM Funnel & Outbound Dashboard',
      description: 'Read-only metabase_ro view excluding is_test=true by default; includes n on every rate.',
    }),
  })) as { id: number };

  const sqlText = fs.readFileSync(path.resolve(process.cwd(), 'sql/queries/funnel_analytics.sql'), 'utf8');
  const sections = sqlText.split(/\n-- \d+\. /).slice(1);

  const dashcards: Array<{ id: number; card_id: number; row: number; col: number; size_x: number; size_y: number }> = [];
  let idx = 0;
  for (const sec of sections) {
    const [titleLine, ...rest] = sec.split('\n');
    const querySql = rest.join('\n').trim();
    if (!querySql) continue;
    const card = (await mbFetch('/api/card', token, {
      method: 'POST',
      body: JSON.stringify({
        name: titleLine.trim(),
        display: 'table',
        dataset_query: {
          type: 'native',
          database: dbId,
          native: { query: querySql },
        },
        visualization_settings: {},
      }),
    })) as { id: number };
    dashcards.push({
      id: -(idx + 1),
      card_id: card.id,
      row: Math.floor(idx / 2) * 6,
      col: (idx % 2) * 12,
      size_x: 12,
      size_y: 6,
    });
    idx += 1;
  }

  await mbFetch(`/api/dashboard/${dash.id}`, token, {
    method: 'PUT',
    body: JSON.stringify({ dashcards }),
  });

  console.log(`Provisioned Metabase dashboard #${dash.id} with ${dashcards.length} SQL cards at ${BASE}/dashboard/${dash.id}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
