import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { BUSINESS_CONFIG, SERVICE_MAP, ServiceId } from '@/config/business';
import { ingestLead } from '@/lib/ingest-service';
import { captureException } from '@/lib/monitoring';

const rateBucket = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(ip: string, limit = 15, windowMs = 60_000): boolean {
  const now = Date.now();
  const cur = rateBucket.get(ip);
  if (!cur || cur.resetAt < now) {
    rateBucket.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= limit) return false;
  cur.count += 1;
  return true;
}

async function verifyTurnstile(token: string | undefined, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; // Local dev without Turnstile secret
  if (!token) return false;

  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    });
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

const IngestPayloadSchema = z.object({
  idempotencyKey: z.string().uuid(),
  name: z.string().min(2).max(120),
  email: z.string().email().max(200),
  phone: z.string().max(40).optional().nullable(),
  brandName: z.string().max(160).optional().nullable(),
  website: z.string().max(300).optional().nullable(),
  instagram: z.string().max(120).optional().nullable(),
  brandStage: z.enum(['idea', 'pre-launch', 'live']).optional().nullable(),
  hasFormula: z.boolean().optional().default(false),
  hasPackaging: z.boolean().optional().default(false),
  expectedVolume: z.string().max(60).optional().nullable(),
  timeline: z.string().max(60).optional().nullable(),
  budgetSignal: z.string().max(100).optional().nullable(),
  region: z.string().max(80).optional().nullable(),
  services: z
    .array(
      z.enum([
        'formulation_existing',
        'packaging_custom',
        'filling_client_solution',
        'label_carton_design',
        'label_stamping',
      ])
    )
    .min(1, 'Select at least one service'),
  message: z.string().max(2500).optional().nullable(),
  consentContact: z.literal(true, {
    errorMap: () => ({ message: 'Contact consent is required to submit a quote request.' }),
  }),
  consentMarketing: z.boolean().optional().default(false),
  consentTextVersion: z.string().max(40).optional(),
  anonymousId: z.string().max(120).optional().nullable(),
  firstTouch: z.record(z.unknown()).optional(),
  lastTouch: z.record(z.unknown()).optional(),
  // Spam / anti-bot fields
  websiteConfirm: z.string().max(200).optional(), // honeypot
  turnstileToken: z.string().max(2048).optional(),
  isTest: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    '127.0.0.1';

  if (!checkRateLimit(ip)) {
    return NextResponse.json({ error: 'Too many requests, please wait a minute.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }

  const parsed = IngestPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const suspectReasons: string[] = [];

  if (data.websiteConfirm && data.websiteConfirm.trim().length > 0) {
    suspectReasons.push('honeypot_filled');
  }

  const turnstileOk = await verifyTurnstile(data.turnstileToken, ip);
  if (!turnstileOk) {
    suspectReasons.push('turnstile_failed');
  }

  const firstTouch = (data.firstTouch || {}) as Record<string, unknown>;
  const lastTouch = (data.lastTouch || {}) as Record<string, unknown>;

  try {
    const res = await ingestLead({
      idempotencyKey: data.idempotencyKey,
      name: data.name,
      email: data.email,
      phone: data.phone,
      brandName: data.brandName,
      website: data.website,
      instagram: data.instagram,
      brandStage: data.brandStage,
      hasFormula: data.hasFormula,
      hasPackaging: data.hasPackaging,
      expectedVolume: data.expectedVolume,
      timeline: data.timeline,
      budgetSignal: data.budgetSignal,
      region: data.region,
      services: data.services as ServiceId[],
      message: data.message,
      consentContact: data.consentContact,
      consentMarketing: data.consentMarketing,
      consentTextVersion: data.consentTextVersion || BUSINESS_CONFIG.privacyVersion,
      ip,
      origin: 'inbound',
      channel: 'web_form',
      source:
        (typeof firstTouch.utm_source === 'string' && firstTouch.utm_source) ||
        (typeof lastTouch.utm_source === 'string' && lastTouch.utm_source) ||
        'direct',
      medium:
        (typeof firstTouch.utm_medium === 'string' && firstTouch.utm_medium) || null,
      campaign:
        (typeof firstTouch.utm_campaign === 'string' && firstTouch.utm_campaign) || null,
      firstTouch,
      lastTouch,
      anonymousId: data.anonymousId || req.cookies.get('pipette_anon_id')?.value || null,
      isTest: data.isTest,
      suspectSpam: suspectReasons.length > 0,
      suspectReasons,
    });

    const quickQuoteEligible = data.services.some(
      (s) => SERVICE_MAP.get(s)?.quickQuoteEligible === true
    );

    return NextResponse.json({
      ok: true,
      leadId: res.leadId,
      submissionId: res.submissionId,
      idempotentReplay: res.idempotentReplay,
      deduplicated: res.deduplicated,
      status: res.status,
      tier: res.tier,
      totalScore: res.totalScore,
      queued: res.queued,
      fallbackToPostgres: res.fallbackToPostgres,
      quickQuoteEligible,
      calcomBookingUrl: BUSINESS_CONFIG.calcomBookingUrl,
      samplePaymentLink: BUSINESS_CONFIG.razorpaySampleLink,
      stripeSampleLink: BUSINESS_CONFIG.stripeSampleLink,
    });
  } catch (err) {
    console.error('[api/ingest] error:', err);
    await captureException(err, { route: '/api/ingest' });
    return NextResponse.json(
      { error: 'Unable to save submission right now. Please try again.' },
      { status: 500 }
    );
  }
}
