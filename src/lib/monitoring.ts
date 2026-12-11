import { ensureRedisReady } from './queue/connection';

const HEARTBEAT_KEY = 'pipette:worker:heartbeat';

interface ParsedSentryDsn {
  endpoint: string;
  publicKey: string;
}

export function parseSentryDsn(dsn = process.env.SENTRY_DSN): ParsedSentryDsn | null {
  const trimmed = dsn?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const projectId = url.pathname.replace(/^\/+/, '');
    const publicKey = url.username;
    if (!projectId || !publicKey) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/store/?sentry_version=7&sentry_key=${publicKey}`,
      publicKey,
    };
  } catch {
    return null;
  }
}

/**
 * Lightweight zero-dependency error reporter for Sentry DSN (falls back to structured log locally).
 */
export async function captureException(
  err: unknown,
  context?: Record<string, unknown>
): Promise<{ sent: boolean; mode: 'sentry' | 'log' }> {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;
  const parsed = parseSentryDsn();

  if (!parsed) {
    console.error('[monitoring]', message, context || {});
    return { sent: false, mode: 'log' };
  }

  try {
    const res = await fetch(parsed.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_id: crypto.randomUUID().replace(/-/g, ''),
        timestamp: new Date().toISOString(),
        platform: 'node',
        level: 'error',
        logger: 'pipette-gtm',
        exception: {
          values: [
            {
              type: err instanceof Error ? err.name : 'Error',
              value: message,
              stacktrace: stack ? { frames: [{ filename: 'worker_or_api', function: stack.slice(0, 800) }] } : undefined,
            },
          ],
        },
        extra: context || {},
      }),
    });
    return { sent: res.ok, mode: 'sentry' };
  } catch {
    console.error('[monitoring:sentry-post-failed]', message, context || {});
    return { sent: false, mode: 'log' };
  }
}

export async function recordWorkerHeartbeat(): Promise<void> {
  try {
    const redis = await ensureRedisReady(1500);
    if (!redis) return;
    await redis.set(HEARTBEAT_KEY, new Date().toISOString(), 'EX', 90);
  } catch {
    // non-fatal if Redis is temporarily down
  }
}

export async function getWorkerHeartbeat(): Promise<{
  alive: boolean;
  lastBeatAt: string | null;
}> {
  try {
    const redis = await ensureRedisReady(1500);
    if (!redis) return { alive: false, lastBeatAt: null };
    const val = await Promise.race([
      redis.get(HEARTBEAT_KEY),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
    ]);
    return { alive: Boolean(val), lastBeatAt: val };
  } catch {
    return { alive: false, lastBeatAt: null };
  }
}
