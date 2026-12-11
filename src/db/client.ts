import fs from 'fs';
import path from 'path';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

declare global {
  var __pipettePool: Pool | undefined;
  var __pipetteEnvLoaded: boolean | undefined;
}

function ensureEnvLoaded() {
  if (global.__pipetteEnvLoaded) return;
  global.__pipetteEnvLoaded = true;
  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore if env is already populated by Next.js or host environment
    }
  }
}

export function getPool(): Pool {
  ensureEnvLoaded();
  if (!global.__pipettePool) {
    const connectionString =
      process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5433/pipette_gtm';
    global.__pipettePool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return global.__pipettePool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDbHealth(): Promise<boolean> {
  try {
    await query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
