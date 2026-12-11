import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/db/client';
import { enqueuePipelineStep } from '@/lib/queue/enqueue';
import { QUEUE_NAMES } from '@/lib/queue/queues';

const SessionSchema = z.object({
  anonymousId: z.string().min(4).max(120),
  landingPage: z.string().max(500).optional(),
  referrer: z.string().max(500).optional().nullable(),
  utmSource: z.string().max(120).optional().nullable(),
  utmMedium: z.string().max(120).optional().nullable(),
  utmCampaign: z.string().max(120).optional().nullable(),
});

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|curl|wget|python-requests|axios/i;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = SessionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid session payload' }, { status: 400 });
    }

    const ua = req.headers.get('user-agent') || '';
    const isBot = BOT_UA_PATTERN.test(ua);
    const landingPage = parsed.data.landingPage || '/';

    await query(
      `INSERT INTO sessions (anonymous_id, landing_page, referrer, utm_source, utm_medium, utm_campaign, is_bot, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        parsed.data.anonymousId,
        landingPage,
        parsed.data.referrer || null,
        parsed.data.utmSource || null,
        parsed.data.utmMedium || null,
        parsed.data.utmCampaign || null,
        isBot,
        ua.slice(0, 300),
      ]
    );

    // Log services_revisit engagement (+4 pts) when a known non-bot lead revisits / or /services
    let revisitRecorded = false;
    if (!isBot && (landingPage === '/' || landingPage.startsWith('/services'))) {
      const leadRes = await query<{ id: string }>(
        `SELECT id FROM leads
         WHERE anonymous_id = $1 AND deleted_at IS NULL
           AND created_at < now() - INTERVAL '5 minutes'
         ORDER BY created_at ASC
         LIMIT 1`,
        [parsed.data.anonymousId]
      );
      if (leadRes.rows.length > 0) {
        const leadId = leadRes.rows[0].id;
        const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
          new Date()
        );
        const inserted = await query(
          `INSERT INTO events (lead_id, type, payload, idempotency_key)
           VALUES ($1, 'services_revisit', $2::jsonb, $3)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [leadId, JSON.stringify({ landingPage }), `revisit_${leadId}_${dayKey}`]
        );
        if (inserted.rows.length > 0) {
          revisitRecorded = true;
          await enqueuePipelineStep(QUEUE_NAMES.SCORE, { leadId }, `revisit_${dayKey}`);
        }
      }
    }

    return NextResponse.json({ recorded: true, isBot, revisitRecorded });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Session error' },
      { status: 500 }
    );
  }
}
