import { Queue, JobsOptions } from 'bullmq';
import { getRedisConnectionOptions } from './connection';

export const QUEUE_NAMES = {
  ENRICH: 'enrich',
  QUALIFY: 'qualify',
  SCORE: 'score',
  NOTIFY: 'notify',
  CRM_SYNC: 'crm-sync',
  DECAY: 'decay',
  SLA_CHECK: 'sla-check',
  DLQ: 'dlq',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/**
 * Custom exponential backoff schedule matching Section 6 (Phase 1):
 * ~1 min, 5 min, 30 min, 2 h, 12 h
 */
export const RETRY_BACKOFF_SCHEDULE_MS = [
  60 * 1000,       // attempt 1 -> 1 min
  5 * 60 * 1000,   // attempt 2 -> 5 min
  30 * 60 * 1000,  // attempt 3 -> 30 min
  2 * 60 * 60 * 1000,  // attempt 4 -> 2 h
  12 * 60 * 60 * 1000, // attempt 5 -> 12 h
] as const;

export function getBackoffDelayMs(attemptsMade: number): number {
  const idx = Math.max(0, Math.min(attemptsMade - 1, RETRY_BACKOFF_SCHEDULE_MS.length - 1));
  return RETRY_BACKOFF_SCHEDULE_MS[idx];
}

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: RETRY_BACKOFF_SCHEDULE_MS.length + 1,
  backoff: {
    type: 'custom',
  },
  removeOnComplete: 500,
  removeOnFail: false,
};

const queueCache = new Map<QueueName, Queue>();

export function getQueue(name: QueueName): Queue {
  let q = queueCache.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: getRedisConnectionOptions(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queueCache.set(name, q);
  }
  return q;
}
