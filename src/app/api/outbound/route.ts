import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/db/client';
import { requireAdminAuth } from '@/lib/admin-auth';
import { ingestLead } from '@/lib/ingest-service';
import { normalizeEmailForMatch } from '@/lib/normalize';

export async function GET(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  const includeTest = req.nextUrl.searchParams.get('includeTest') === 'true';
  try {
    const targetsRes = await query(
      `SELECT id, brand_name, website_domain, instagram, list_source, source_recorded_at,
              fit_score, contact_name, contact_role, email, email_status, status,
              variant, first_touch_at, lead_id, is_test
       FROM outbound_targets
       WHERE ($1::boolean = true OR is_test = false)
       ORDER BY fit_score DESC, created_at DESC
       LIMIT 150`,
      [includeTest]
    );

    const suppressionRes = await query(
      `SELECT email_or_domain, reason, added_at FROM suppression_list ORDER BY added_at DESC LIMIT 100`
    );

    const variantStats = await query(
      `SELECT
         COALESCE(variant, 'unassigned') AS variant,
         COUNT(*) FILTER (WHERE status IN ('contacted', 'replied'))::int AS contacted_n,
         COUNT(*) FILTER (WHERE status = 'replied')::int AS replied_n,
         COUNT(*) FILTER (WHERE status = 'suppressed')::int AS suppressed_n
       FROM outbound_targets
       WHERE ($1::boolean = true OR is_test = false)
       GROUP BY 1`,
      [includeTest]
    );

    return NextResponse.json({
      targets: targetsRes.rows,
      suppressionList: suppressionRes.rows,
      variantStats: variantStats.rows,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Outbound fetch error' },
      { status: 500 }
    );
  }
}

const OutboundActionSchema = z.object({
  action: z.enum([
    'log_touch',
    'log_reply',
    'log_bounce',
    'log_opt_out',
    'add_target',
    'import_csv',
    'add_suppression',
  ]),
  targetId: z.string().uuid().optional(),
  variant: z.enum(['problem_led', 'sample_offer_led']).optional(),
  brandName: z.string().optional(),
  websiteDomain: z.string().optional(),
  instagram: z.string().optional(),
  listSource: z.string().optional(),
  contactName: z.string().optional(),
  contactRole: z.string().optional(),
  email: z.string().email().optional(),
  emailOrDomain: z.string().min(3).optional(),
  suppressionReason: z.enum(['bounce', 'opt_out', 'unsubscribe', 'complaint', 'manual']).optional(),
  csvText: z.string().optional(),
  fitScore: z.number().min(0).max(70).optional(),
  isTest: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const parsed = OutboundActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }
    const d = parsed.data;

    if (d.action === 'add_suppression') {
      if (!d.emailOrDomain) {
        return NextResponse.json({ error: 'emailOrDomain required' }, { status: 400 });
      }
      const key = d.emailOrDomain.includes('@')
        ? normalizeEmailForMatch(d.emailOrDomain)
        : d.emailOrDomain.trim().toLowerCase();
      await query(
        `INSERT INTO suppression_list (email_or_domain, reason) VALUES ($1, $2)
         ON CONFLICT (email_or_domain) DO UPDATE SET reason = EXCLUDED.reason`,
        [key, d.suppressionReason || 'manual']
      );
      return NextResponse.json({ ok: true, emailOrDomain: key });
    }

    if (d.action === 'import_csv') {
      if (!d.csvText) {
        return NextResponse.json({ error: 'csvText required' }, { status: 400 });
      }
      const lines = d.csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      let imported = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim());
        const [brandName, websiteDomain, instagram, listSource, contactName, contactRole, email, emailStatus, fitScoreStr, variantStr] = cols;
        if (!brandName) continue;
        const emailNorm = email ? normalizeEmailForMatch(email) : null;
        const exists = await query(
          `SELECT 1 FROM outbound_targets WHERE brand_name = $1 AND COALESCE(email_norm, '') = $2 LIMIT 1`,
          [brandName, emailNorm || '']
        );
        if (exists.rows.length > 0) continue;
        const validVariant =
          variantStr === 'problem_led' || variantStr === 'sample_offer_led' ? variantStr : null;
        const validStatus =
          emailStatus === 'verified' || emailStatus === 'risky' ? emailStatus : 'none';
        await query(
          `INSERT INTO outbound_targets (
             brand_name, website_domain, instagram, list_source, fit_score,
             contact_name, contact_role, email, email_norm, email_status, variant, is_test
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            brandName,
            websiteDomain || null,
            instagram || null,
            listSource || 'csv_import',
            Number(fitScoreStr) || 45,
            contactName || null,
            contactRole || 'Founder',
            email || null,
            emailNorm,
            validStatus,
            validVariant,
            d.isTest,
          ]
        );
        imported += 1;
      }
      return NextResponse.json({ ok: true, imported });
    }

    if (d.action === 'add_target') {
      if (!d.brandName) {
        return NextResponse.json({ error: 'brandName required' }, { status: 400 });
      }
      const emailNorm = d.email ? normalizeEmailForMatch(d.email) : null;
      const inserted = await query<{ id: string }>(
        `INSERT INTO outbound_targets (
           brand_name, website_domain, instagram, list_source, fit_score,
           contact_name, contact_role, email, email_norm, email_status, variant, is_test
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [
          d.brandName,
          d.websiteDomain || null,
          d.instagram || null,
          d.listSource || 'manual_research',
          d.fitScore ?? 45,
          d.contactName || null,
          d.contactRole || 'Founder',
          d.email || null,
          emailNorm,
          d.email ? 'verified' : 'none',
          d.variant || null,
          d.isTest,
        ]
      );
      return NextResponse.json({ ok: true, id: inserted.rows[0].id });
    }

    if (!d.targetId) {
      return NextResponse.json({ error: 'targetId required' }, { status: 400 });
    }

    const targetRes = await query<{
      id: string;
      brand_name: string;
      website_domain: string | null;
      instagram: string | null;
      contact_name: string | null;
      email: string | null;
      email_norm: string | null;
      variant: string | null;
      is_test: boolean;
    }>(`SELECT * FROM outbound_targets WHERE id = $1`, [d.targetId]);

    if (targetRes.rows.length === 0) {
      return NextResponse.json({ error: 'Target not found' }, { status: 404 });
    }
    const target = targetRes.rows[0];

    if (d.action === 'log_touch') {
      // Check suppression list before every send!
      const suppressed = await query(
        `SELECT 1 FROM suppression_list WHERE email_or_domain = $1 OR email_or_domain = $2 LIMIT 1`,
        [target.email_norm || '', target.website_domain || '']
      );
      if (suppressed.rows.length > 0) {
        return NextResponse.json(
          { error: 'Blocked by suppression_list (previous bounce or opt-out).' },
          { status: 409 }
        );
      }

      await query(
        `UPDATE outbound_targets
         SET status = 'contacted',
             variant = COALESCE($2, variant),
             first_touch_at = COALESCE(first_touch_at, now())
         WHERE id = $1`,
        [target.id, d.variant || null]
      );
      await query(
        `INSERT INTO events (outbound_target_id, type, payload, idempotency_key)
         VALUES ($1, 'email_sent', $2::jsonb, $3)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          target.id,
          JSON.stringify({ variant: d.variant || target.variant }),
          `out_touch:${target.id}`,
        ]
      );
      return NextResponse.json({ ok: true });
    }

    if (d.action === 'log_bounce' || d.action === 'log_opt_out') {
      const reason = d.action === 'log_bounce' ? 'bounce' : 'opt_out';
      await query(`UPDATE outbound_targets SET status = 'suppressed' WHERE id = $1`, [target.id]);
      if (target.email_norm) {
        await query(
          `INSERT INTO suppression_list (email_or_domain, reason) VALUES ($1, $2)
           ON CONFLICT (email_or_domain) DO UPDATE SET reason = EXCLUDED.reason`,
          [target.email_norm, reason]
        );
      }
      await query(
        `INSERT INTO events (outbound_target_id, type, payload) VALUES ($1, $2, '{}'::jsonb)`,
        [target.id, reason]
      );
      return NextResponse.json({ ok: true, suppressed: true });
    }

    if (d.action === 'log_reply') {
      if (!target.email) {
        return NextResponse.json({ error: 'Target has no email to promote to lead' }, { status: 400 });
      }
      // Promote reply into leads through the exact same ingest path (dedupe + idempotency apply)
      const promoted = await ingestLead({
        idempotencyKey: crypto.randomUUID(),
        name: target.contact_name || target.brand_name,
        email: target.email,
        brandName: target.brand_name,
        website: target.website_domain ? `https://${target.website_domain}` : null,
        instagram: target.instagram,
        brandStage: 'live',
        services: ['formulation_existing'],
        message: `Positive outbound reply (variant: ${target.variant || 'unassigned'})`,
        consentContact: true,
        consentMarketing: false,
        consentTextVersion: 'outbound-reply-v1',
        origin: 'outbound',
        channel: 'email',
        source: 'outbound_manual',
        campaign: target.variant || 'outbound_batch_1',
        isTest: target.is_test,
      });

      await query(
        `UPDATE outbound_targets SET status = 'replied', lead_id = $2 WHERE id = $1`,
        [target.id, promoted.leadId]
      );
      await query(
        `INSERT INTO events (lead_id, outbound_target_id, type, payload)
         VALUES ($1, $2, 'reply', $3::jsonb)`,
        [promoted.leadId, target.id, JSON.stringify({ variant: target.variant })]
      );

      return NextResponse.json({ ok: true, leadId: promoted.leadId });
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Outbound action error' },
      { status: 500 }
    );
  }
}
