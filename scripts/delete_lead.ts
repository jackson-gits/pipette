import { query } from '../src/db/client';
import { deleteLeadFromHubSpot } from '../src/lib/integrations/hubspot';
import { deleteContactFromBrevo } from '../src/lib/integrations/brevo';

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error('Usage: npm run delete:lead -- <email>');
    process.exit(1);
  }

  const res = await query<{ id: string; email: string; hubspot_id: string | null }>(
    `SELECT id, email, hubspot_id FROM leads WHERE lower(email) = lower($1)`,
    [email]
  );

  if (res.rows.length === 0) {
    console.log(`No lead found for ${email}`);
    process.exit(0);
  }

  for (const lead of res.rows) {
    const hs = lead.hubspot_id ? await deleteLeadFromHubSpot(lead.hubspot_id) : { deleted: true };
    const brevo = await deleteContactFromBrevo(lead.email);
    await query(`DELETE FROM leads WHERE id = $1`, [lead.id]);
    await query(`DELETE FROM cost_ledger WHERE subject_id = $1`, [lead.id]);
    await query(`DELETE FROM enrichment WHERE subject_id = $1`, [lead.id]);

    console.log(`Deleted lead ${lead.id}:`, {
      postgres: true,
      hubspot: hs.deleted,
      brevo: brevo.deleted,
      clay: 'Check Clay table and delete row manually if synced.',
    });
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
