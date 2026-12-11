import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { query } from '@/db/client';
import { requireAdminAuth } from '@/lib/admin-auth';
import { deleteLeadFromHubSpot } from '@/lib/integrations/hubspot';
import { deleteContactFromBrevo } from '@/lib/integrations/brevo';

const DeleteSchema = z.object({
  leadId: z.string().uuid(),
});

/**
 * DPDP Act Compliance Deletion Endpoint:
 * Removes personal data from Postgres (cascading submissions/events/stage_history),
 * HubSpot, Brevo, and records Clay manual/API purge status.
 */
export async function POST(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  try {
    const body = await req.json();
    const parsed = DeleteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Valid leadId UUID required' }, { status: 400 });
    }

    const leadRes = await query<{ id: string; email: string; hubspot_id: string | null }>(
      `SELECT id, email, hubspot_id FROM leads WHERE id = $1`,
      [parsed.data.leadId]
    );
    if (leadRes.rows.length === 0) {
      return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    }

    const lead = leadRes.rows[0];
    const [hubspotRes, brevoRes] = await Promise.all([
      lead.hubspot_id ? deleteLeadFromHubSpot(lead.hubspot_id) : Promise.resolve({ deleted: true }),
      deleteContactFromBrevo(lead.email),
    ]);

    // Hard delete cascades to submissions, events, stage_history, qualification, messages
    await query(`DELETE FROM leads WHERE id = $1`, [lead.id]);
    await query(`DELETE FROM cost_ledger WHERE subject_id = $1`, [lead.id]);
    await query(`DELETE FROM enrichment WHERE subject_id = $1`, [lead.id]);

    return NextResponse.json({
      ok: true,
      deletedLeadId: lead.id,
      systems: {
        postgres: true,
        hubspot: hubspotRes.deleted,
        brevo: brevoRes.deleted,
        clay: 'Manual row purge required if synced to Clay table (see docs/DELETION_RUNBOOK.md)',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Deletion failed' },
      { status: 500 }
    );
  }
}
