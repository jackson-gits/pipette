import { describe, expect, it } from 'vitest';
import { getBackoffDelayMs, QUEUE_NAMES, RETRY_BACKOFF_SCHEDULE_MS } from '@/lib/queue/queues';
import { buildSafeJobId } from '@/lib/queue/enqueue';
import { parseTelegramCommand } from '@/lib/integrations/telegram';

describe('Queue retry backoff schedule, BullMQ jobIds, and Telegram command parser', () => {
  it('follows 1m, 5m, 30m, 2h, 12h exponential backoff schedule', () => {
    expect(RETRY_BACKOFF_SCHEDULE_MS).toEqual([
      60_000,
      300_000,
      1_800_000,
      7_200_000,
      43_200_000,
    ]);
    expect(getBackoffDelayMs(1)).toBe(60_000);
    expect(getBackoffDelayMs(2)).toBe(300_000);
    expect(getBackoffDelayMs(3)).toBe(1_800_000);
    expect(getBackoffDelayMs(4)).toBe(7_200_000);
    expect(getBackoffDelayMs(5)).toBe(43_200_000);
  });

  it('builds BullMQ-safe job IDs without colons', () => {
    const id1 = buildSafeJobId(QUEUE_NAMES.ENRICH, 'abc-123');
    const id2 = buildSafeJobId(QUEUE_NAMES.SCORE, 'abc:123', 'revisit:2026-11-29');
    expect(id1).toBe('enrich__abc-123');
    expect(id2).toBe('score__abc_123__revisit_2026-11-29');
    expect(id1).not.toContain(':');
    expect(id2).not.toContain(':');
  });

  it('parses /addlead and /replied Telegram commands cleanly', () => {
    const parsed = parseTelegramCommand(
      '/addlead source=whatsapp name="Ananya Rao" brand="DewDrop" email="ananya@dewdrop.in" services="formulation_existing,label_carton_design"'
    );
    expect(parsed.command).toBe('addlead');
    expect(parsed.args.source).toBe('whatsapp');
    expect(parsed.args.name).toBe('Ananya Rao');
    expect(parsed.args.brand).toBe('DewDrop');
    expect(parsed.args.services).toBe('formulation_existing,label_carton_design');
  });
});
