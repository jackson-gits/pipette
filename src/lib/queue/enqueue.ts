import { query } from '@/db/client';
import { getQueue, QUEUE_NAMES, QueueName } from './queues';
import { checkRedisHealth } from './connection';

export interface PipelineJobPayload {
  leadId: string;
  ingestLogId?: string;
  deduplicated?: boolean;
}

/**
 * BullMQ v5 forbids colons (`:`) in custom jobIds.
 * Builds a deterministic, BullMQ-safe job identifier.
 */
export function buildSafeJobId(queueName: QueueName, leadId: string, jobIdSuffix?: string): string {
  const sanitize = (val: string) => val.replace(/[^a-zA-Z0-9_-]/g, '_');
  const base = `${sanitize(queueName)}__${sanitize(leadId)}`;
  return jobIdSuffix ? `${base}__${sanitize(jobIdSuffix)}` : base;
}

/**
 * Enqueues a BullMQ job containing only IDs (Postgres remains the system of record).
 * If Redis is down, marks ingest_log as 'pending' so the worker recovery loop picks it up once Redis returns.
 */
export async function enqueuePipelineStep(
  queueName: QueueName,
  payload: PipelineJobPayload,
  jobIdSuffix?: string
): Promise<{ queued: boolean; jobId?: string; fallbackToPostgres: boolean }> {
  const jobId = buildSafeJobId(queueName, payload.leadId, jobIdSuffix);

  try {
    const redisUp = await checkRedisHealth();
    if (!redisUp) {
      throw new Error('Redis unavailable');
    }

    const q = getQueue(queueName);
    await q.add(queueName, payload, { jobId });

    await query(
      `INSERT INTO job_audit (job_id, queue, lead_id, status, attempts)
       VALUES ($1, $2, $3, 'queued', 0)`,
      [jobId, queueName, payload.leadId]
    ).catch(() => {});

    if (payload.ingestLogId) {
      await query(`UPDATE ingest_log SET status = 'queued' WHERE id = $1 AND status = 'pending'`, [
        payload.ingestLogId,
      ]).catch(() => {});
    }

    return { queued: true, jobId, fallbackToPostgres: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Queue error';
    if (payload.ingestLogId) {
      await query(
        `UPDATE ingest_log
         SET status = 'pending', last_error = $2, next_retry_at = now() + INTERVAL '30 seconds'
         WHERE id = $1`,
        [payload.ingestLogId, message]
      ).catch(() => {});
    }
    return { queued: false, fallbackToPostgres: true };
  }
}

export async function enqueueLeadPipeline(
  leadId: string,
  ingestLogId?: string,
  deduplicated?: boolean
) {
  return enqueuePipelineStep(QUEUE_NAMES.ENRICH, { leadId, ingestLogId, deduplicated }, ingestLogId);
}
