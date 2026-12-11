import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/db/client';
import { normalizeEmailForMatch } from '@/lib/normalize';

const ClayCallbackSchema = z.object({
  subjectId: z.string().uuid(),
  subjectType: z.enum(['lead', 'target']).optional().default('lead'),
  email: z.string().email().optional().nullable(),
  verifiedEmail: z.string().email().optional().nullable(),
  contactName: z.string().max(160).optional().nullable(),
  contactRole: z.string().max(160).optional().nullable(),
  emailStatus: z.enum(['verified', 'risky', 'none']).optional(),
  creditsUsed: z.number().min(0).max(100).optional().default(0),
  providerDetail: z.string().max(120).optional().nullable(),
  raw: z.record(z.unknown()).optional(),
});

function verifyClaySecret(req: NextRequest): boolean {
  const secret = process.env.CLAY_API_KEY;
  if (!secret) return false;

  const headerToken =
    req.headers.get('x-clay-webhook-auth') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';

  const a = Buffer.from(headerToken, 'utf8');
  const b = Buffer.from(secret, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Callback webhook for Clay's internal enrichment waterfall (Prospeo, Findymail,
 * Dropcontact, LeadMagic, etc.) to persist enriched contact/email results back to Postgres.
 */
export async function POST(req: NextRequest) {
  if (!verifyClaySecret(req)) {
    return NextResponse.json({ error: 'Invalid Clay auth token' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = ClayCallbackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const resolvedEmail = d.verifiedEmail || d.email || null;
  const hit = Boolean(resolvedEmail);

  await query(
    `INSERT INTO enrichment (subject_type, subject_id, provider, waterfall_step, hit, raw, credits_used)
     VALUES ($1, $2, 'clay', 2, $3, $4::jsonb, $5)`,
    [
      d.subjectType,
      d.subjectId,
      hit,
      JSON.stringify({
        mode: 'clay_callback',
        providerDetail: d.providerDetail ?? null,
        verifiedEmail: resolvedEmail,
        contactName: d.contactName ?? null,
        contactRole: d.contactRole ?? null,
        ...(d.raw || {}),
      }),
      d.creditsUsed,
    ]
  );

  if (d.creditsUsed > 0) {
    await query(
      `INSERT INTO cost_ledger (subject_id, item, units, cost) VALUES ($1, 'enrichment:clay', $2, 0)`,
      [d.subjectId, d.creditsUsed]
    );
  }

  if (d.subjectType === 'target') {
    const emailNorm = resolvedEmail ? normalizeEmailForMatch(resolvedEmail) : null;
    const emailStatus = d.emailStatus || (resolvedEmail ? 'verified' : 'none');
    await query(
      `UPDATE outbound_targets
       SET email = COALESCE($2, email),
           email_norm = COALESCE($3, email_norm),
           email_status = CASE WHEN $2 IS NOT NULL THEN $4 ELSE email_status END,
           contact_name = COALESCE($5, contact_name),
           contact_role = COALESCE($6, contact_role)
       WHERE id = $1`,
      [d.subjectId, resolvedEmail, emailNorm, emailStatus, d.contactName || null, d.contactRole || null]
    );
  } else if (hit) {
    await query(
      `INSERT INTO events (lead_id, type, payload, idempotency_key)
       VALUES ($1, 'clay_enriched', $2::jsonb, $3)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        d.subjectId,
        JSON.stringify({
          verifiedEmail: resolvedEmail,
          contactName: d.contactName ?? null,
          contactRole: d.contactRole ?? null,
          providerDetail: d.providerDetail ?? null,
        }),
        `clay_enriched:${d.subjectId}:${resolvedEmail}`,
      ]
    );
  }

  return NextResponse.json({
    ok: true,
    subjectId: d.subjectId,
    subjectType: d.subjectType,
    hit,
  });
}
