-- Migration 002: Row-Level Security (RLS) & Read-Only Analytics Role

-- Create read-only role for Metabase / BI tools (safe if already exists)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'metabase_ro') THEN
    CREATE ROLE metabase_ro LOGIN PASSWORD 'metabase_ro_pass';
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO metabase_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO metabase_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO metabase_ro;

-- Enable Row-Level Security on tables containing PII
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbound_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;

-- Allow table owners / service role / read-only BI role explicit access
-- In Supabase/Postgres, service_role / superuser bypasses RLS; explicit policy for metabase_ro & postgres
DROP POLICY IF EXISTS leads_read_all ON leads;
CREATE POLICY leads_read_all ON leads
  FOR SELECT TO metabase_ro
  USING (deleted_at IS NULL);

DROP POLICY IF EXISTS leads_service_all ON leads;
CREATE POLICY leads_service_all ON leads
  FOR ALL TO postgres
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS submissions_read_all ON submissions;
CREATE POLICY submissions_read_all ON submissions
  FOR SELECT TO metabase_ro
  USING (true);

DROP POLICY IF EXISTS submissions_service_all ON submissions;
CREATE POLICY submissions_service_all ON submissions
  FOR ALL TO postgres
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS outbound_read_all ON outbound_targets;
CREATE POLICY outbound_read_all ON outbound_targets
  FOR SELECT TO metabase_ro
  USING (true);

DROP POLICY IF EXISTS outbound_service_all ON outbound_targets;
CREATE POLICY outbound_service_all ON outbound_targets
  FOR ALL TO postgres
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS messages_read_all ON messages;
CREATE POLICY messages_read_all ON messages
  FOR SELECT TO metabase_ro
  USING (true);

DROP POLICY IF EXISTS messages_service_all ON messages;
CREATE POLICY messages_service_all ON messages
  FOR ALL TO postgres
  USING (true)
  WITH CHECK (true);
