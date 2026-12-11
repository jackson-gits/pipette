import IORedis from 'ioredis';

declare global {
  var __pipetteRedis: IORedis | undefined;
}

export function getRedisConnectionOptions() {
  const url = process.env.REDIS_URL || 'redis://localhost:6379';
  const parsed = new URL(url);
  return {
    host: parsed.hostname || 'localhost',
    port: Number(parsed.port || 6379),
    password: parsed.password || undefined,
    username: parsed.username || undefined,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null as null,
    enableReadyCheck: false,
    lazyConnect: true,
    retryStrategy: (times: number) => Math.min(times * 500, 5000),
  };
}

export function getRedisClient(): IORedis {
  if (
    !global.__pipetteRedis ||
    global.__pipetteRedis.status === 'end' ||
    global.__pipetteRedis.status === 'close'
  ) {
    global.__pipetteRedis = new IORedis({
      ...getRedisConnectionOptions(),
      enableOfflineQueue: false,
      connectTimeout: 1500,
    });
    global.__pipetteRedis.on('error', () => {
      // Handled gracefully by callers so Postgres ingest_log fallback still works
    });
  }
  return global.__pipetteRedis;
}

export async function ensureRedisReady(timeoutMs = 1500): Promise<IORedis | null> {
  try {
    const client = getRedisClient();
    if (client.status === 'ready') return client;

    if (client.status === 'wait') {
      await Promise.race([
        client.connect(),
        new Promise<void>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
      ]);
    } else if (client.status === 'connecting' || client.status === 'connect' || client.status === 'reconnecting') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('timeout'));
        }, timeoutMs);
        const onReady = () => {
          cleanup();
          resolve();
        };
        const onFail = () => {
          cleanup();
          reject(new Error('redis_not_ready'));
        };
        const cleanup = () => {
          clearTimeout(timer);
          client.off('ready', onReady);
          client.off('error', onFail);
          client.off('close', onFail);
        };
        client.once('ready', onReady);
        client.once('error', onFail);
        client.once('close', onFail);
      });
    }

    return (client.status as string) === 'ready' ? client : null;
  } catch {
    return null;
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const client = await ensureRedisReady(1500);
    if (!client) return false;
    const res = await Promise.race([
      client.ping(),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
    ]);
    return res === 'PONG';
  } catch {
    return false;
  }
}
