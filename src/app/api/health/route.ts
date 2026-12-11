import { NextResponse } from 'next/server';
import { checkDbHealth } from '@/db/client';
import { checkRedisHealth } from '@/lib/queue/connection';
import { getWorkerHeartbeat, parseSentryDsn } from '@/lib/monitoring';

export async function GET() {
  const [dbOk, redisOk, worker] = await Promise.all([
    checkDbHealth(),
    checkRedisHealth(),
    getWorkerHeartbeat(),
  ]);
  const healthy = dbOk; // Redis down is degraded (Postgres ingest_log handles durability)

  return NextResponse.json(
    {
      status: dbOk && redisOk ? 'ok' : dbOk ? 'degraded_redis' : 'down',
      postgres: dbOk,
      redis: redisOk,
      worker,
      sentryConfigured: Boolean(parseSentryDsn()),
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 }
  );
}
