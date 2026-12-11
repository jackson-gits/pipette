# Metabase BI Dashboard Setup (Read-Only `metabase_ro`)

Metabase runs in Docker at `http://localhost:3002` (`docker compose up -d`).

## Option A: Automated Provisioning (13 Funnel Cards + Dashboard)
If you have completed the initial Metabase admin login, run:
```bash
METABASE_EMAIL=you@example.com METABASE_PASSWORD=yourpass npx tsx scripts/setup_metabase.ts
```
This connects Metabase to Postgres using the least-privilege `metabase_ro` role and creates the **Serum GTM Funnel & Outbound Dashboard** from [`sql/queries/funnel_analytics.sql`](../sql/queries/funnel_analytics.sql).

## Option B: Manual Connection in Metabase UI
1. Open `http://localhost:3002` -> **Admin Settings -> Databases -> Add database**.
2. Select **PostgreSQL**:
   - **Host:** `postgres` (Docker internal network)
   - **Port:** `5432`
   - **Database name:** `pipette_gtm`
   - **Username:** `metabase_ro`
   - **Password:** `metabase_ro_pass`
3. Paste each query from [`sql/queries/funnel_analytics.sql`](../sql/queries/funnel_analytics.sql) into Metabase Native SQL Questions and pin them to a dashboard.
