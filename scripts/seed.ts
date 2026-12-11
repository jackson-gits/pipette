import { withTransaction } from '../src/db/client';
import { ServiceId } from '../src/config/business';
import { calculateLeadScore } from '../src/lib/scoring';
import { normalizeEmailForMatch } from '../src/lib/normalize';
import { MockLLMAdapter, qualifyLeadWithLLM } from '../src/lib/llm/client';
import { QualificationPromptInput } from '../src/lib/llm/schema';

const ALL_SERVICES: ServiceId[] = [
  'formulation_existing',
  'packaging_custom',
  'filling_client_solution',
  'label_carton_design',
  'label_stamping',
];

const STAGES: Array<'idea' | 'pre-launch' | 'live'> = ['idea', 'pre-launch', 'live'];
const VOLUMES = ['under_100', '100_500', '500_2000', '2000_plus'];
const TIMELINES = ['within_3_months', '3_to_6_months', 'just_exploring'];
const SOURCES = ['google_organic', 'instagram_ads', 'whatsapp', 'referral', 'direct'];
const LOST_REASONS = ['no_budget', 'unresponsive', 'went_elsewhere', 'timing', 'other'] as const;

async function seed() {
  console.log('[seed] Resetting prior synthetic test rows (is_test = true) and seeding 300 leads + 100 outbound targets...');

  await withTransaction(async (client) => {
    // Idempotent cleanup of prior synthetic seed data
    await client.query(`DELETE FROM cost_ledger WHERE subject_id IN (SELECT id FROM leads WHERE is_test = true)`);
    await client.query(`DELETE FROM enrichment WHERE subject_id IN (SELECT id FROM leads WHERE is_test = true)`);
    await client.query(`DELETE FROM signals WHERE subject_id IN (SELECT id FROM leads WHERE is_test = true)`);
    await client.query(`DELETE FROM experiments WHERE subject_id IN (SELECT id FROM outbound_targets WHERE is_test = true)`);
    await client.query(`DELETE FROM outbound_targets WHERE is_test = true`);
    await client.query(`DELETE FROM leads WHERE is_test = true`);
    await client.query(`DELETE FROM sessions WHERE anonymous_id LIKE 'test-anon-%'`);
    await client.query(`DELETE FROM ingest_log WHERE last_error LIKE '%Custom Id cannot contain%'`);

    // 1. Seed 300 synthetic inbound leads + sessions + stage_history + enrichment + qualification
    let hotCount = 0;
    let warmCount = 0;
    let coldCount = 0;

    for (let i = 1; i <= 300; i++) {
      const email = `founder${i}@testbrand${i}.example`;
      const emailNorm = normalizeEmailForMatch(email);
      const anonId = `test-anon-${i}`;
      const source = SOURCES[i % SOURCES.length];
      const brandStage = STAGES[i % STAGES.length];
      const expectedVolume = VOLUMES[i % VOLUMES.length];
      // Offset timeline independently from brandStage so live+within_3_months combinations occur
      const timeline = TIMELINES[(i + Math.floor(i / 3)) % TIMELINES.length];
      const primarySvc = ALL_SERVICES[i % ALL_SERVICES.length];
      const svcs: ServiceId[] =
        i % 3 === 0 ? [primarySvc, ALL_SERVICES[(i + 1) % ALL_SERVICES.length]] : [primarySvc];
      const wantsCustom = i % 15 === 0;
      const isLive = brandStage === 'live';
      const budgetSignal = i % 2 === 0 ? 'ready_50k_plus' : 'none';
      const reachable = isLive || i % 2 === 0;

      await client.query(
        `INSERT INTO sessions (anonymous_id, landing_page, utm_source, utm_medium, is_bot)
         VALUES ($1, '/', $2, 'cpc', false)`,
        [anonId, source]
      );

      const score = calculateLeadScore({
        services: svcs,
        brandStage,
        expectedVolume,
        timeline,
        budgetSignal,
        websiteOrInstagramReachable: reachable,
        region: 'india',
        wantsCustomFormula: wantsCustom,
      });

      if (score.tier === 'hot') hotCount += 1;
      else if (score.tier === 'warm') warmCount += 1;
      else coldCount += 1;

      const status = wantsCustom
        ? 'disqualified'
        : i % 14 === 0
          ? 'lost'
          : i % 12 === 0
            ? 'won'
            : i % 8 === 0
              ? 'sample_or_quote_sent'
              : i % 5 === 0
                ? 'consultation_booked'
                : score.tier !== 'cold'
                  ? 'qualified'
                  : 'new';

      const lostReason = status === 'lost' ? LOST_REASONS[i % LOST_REASONS.length] : null;
      const contactedAt =
        score.tier === 'hot' && i % 2 === 0
          ? new Date(Date.now() - ((i % 9) + 1) * 600_000)
          : null;

      const leadRes = await client.query<{ id: string }>(
        `INSERT INTO leads (
          name, email, email_norm, brand_name, website_domain, instagram,
          brand_stage, expected_volume, timeline, budget_signal, region,
          origin, channel, source, first_touch, last_touch, anonymous_id, status, tier,
          fit_score, engagement_score, total_score, contacted_at, lost_reason,
          marketing_consent, is_test
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, 'india',
          'inbound', 'web_form', $11, $12::jsonb, $12::jsonb, $13, $14, $15,
          $16, $17, $18, $19, $20,
          $21, true
        ) RETURNING id`,
        [
          `Test Founder ${i}`,
          email,
          emailNorm,
          `Test Serum Brand ${i}`,
          `testbrand${i}.example`,
          `testserum${i}`,
          brandStage,
          expectedVolume,
          timeline,
          budgetSignal,
          source,
          JSON.stringify({ utm_source: source, utm_medium: 'cpc' }),
          anonId,
          status,
          score.tier,
          score.fitScore,
          score.engagementScore,
          score.totalScore,
          contactedAt,
          lostReason,
          i % 2 === 0,
        ]
      );

      const leadId = leadRes.rows[0].id;

      await client.query(
        `INSERT INTO submissions (lead_id, idempotency_key, services, message, consent_contact, consent_marketing, consent_text_version)
         VALUES ($1, $2, $3::text[], $4, true, $5, 'v1.0-seed')
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          leadId,
          `seed-sub-${i}`,
          svcs,
          wantsCustom
            ? 'Looking for a completely custom formula developed from scratch via R&D.'
            : `Interested in ${svcs.join(', ')} for our ${brandStage} skincare line.`,
          i % 2 === 0,
        ]
      );

      await client.query(
        `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, 'lead', 'system')`,
        [leadId]
      );
      if (['qualified', 'consultation_booked', 'sample_or_quote_sent', 'won'].includes(status)) {
        await client.query(
          `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, 'qualified', 'system')`,
          [leadId]
        );
      }
      if (['consultation_booked', 'sample_or_quote_sent', 'won'].includes(status)) {
        await client.query(
          `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, 'consultation_booked', 'webhook')`,
          [leadId]
        );
      }
      if (['sample_or_quote_sent', 'won'].includes(status)) {
        await client.query(
          `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, 'sample_or_quote_sent', 'human')`,
          [leadId]
        );
        await client.query(
          `INSERT INTO events (lead_id, type, payload, idempotency_key)
           VALUES ($1, 'sample_requested', '{"sampleType":"paid"}'::jsonb, $2)`,
          [leadId, `seed-sample-${i}`]
        );
      }
      if (status === 'won') {
        await client.query(
          `INSERT INTO stage_history (lead_id, stage, changed_by) VALUES ($1, 'won', 'webhook')`,
          [leadId]
        );
      }

      if (i % 6 === 0) {
        await client.query(
          `INSERT INTO signals (subject_type, subject_id, type, evidence_url, points)
           VALUES ('lead', $1, 'new_launch', $2, 5)`,
          [leadId, `https://instagram.com/testserum${i}`]
        );
      }

      // Enrichment waterfall sample
      const provider = i % 4 === 0 ? 'apollo' : i % 3 === 0 ? 'clay' : 'own_checks';
      await client.query(
        `INSERT INTO enrichment (subject_type, subject_id, provider, waterfall_step, hit, raw, credits_used)
         VALUES ('lead', $1, $2, $3, $4, '{"seed":true}'::jsonb, $5)`,
        [
          leadId,
          provider,
          provider === 'own_checks' ? 1 : provider === 'clay' ? 2 : 3,
          i % 5 !== 0,
          provider === 'own_checks' ? 0 : 1,
        ]
      );
      if (provider !== 'own_checks') {
        await client.query(
          `INSERT INTO cost_ledger (subject_id, item, units, cost) VALUES ($1, $2, 1, 0)`,
          [leadId, `enrichment:${provider}`]
        );
      }

      // First 60 leads get blind human labels (70% dev / 30% heldout) for LLM eval
      if (i <= 60) {
        const humanLabel =
          wantsCustom || brandStage === 'idea' ? 'low' : brandStage === 'live' ? 'high' : 'medium';
        const labelSet = i <= 42 ? 'dev' : 'heldout';
        const qualInput: QualificationPromptInput = {
          brandName: `Test Serum Brand ${i}`,
          brandStage,
          services: svcs,
          expectedVolume,
          timeline,
          message: wantsCustom ? 'Need custom formula from scratch.' : 'Need existing formula.',
        };
        const qual = await qualifyLeadWithLLM(qualInput, {
          adapter: new MockLLMAdapter(qualInput, reachable),
        });
        await client.query(
          `INSERT INTO qualification (lead_id, model, prompt_version, output, latency_ms, human_label, label_set)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
          [
            leadId,
            qual.model,
            qual.promptVersion,
            JSON.stringify(qual.output),
            qual.latencyMs,
            humanLabel,
            labelSet,
          ]
        );
      }
    }

    // 2. Seed 100 synthetic outbound targets (50 contacted: 25 problem_led, 25 sample_offer_led)
    console.log('[seed] Inserting 100 synthetic outbound targets (is_test = true)...');
    for (let j = 1; j <= 100; j++) {
      const contacted = j <= 50;
      const variant = j <= 25 ? 'problem_led' : j <= 50 ? 'sample_offer_led' : null;
      const status = contacted
        ? j % 12 === 0
          ? 'replied'
          : j % 24 === 0
            ? 'suppressed'
            : 'contacted'
        : 'target';
      const targetRes = await client.query<{ id: string }>(
        `INSERT INTO outbound_targets (
           brand_name, website_domain, instagram, list_source, fit_score,
           contact_name, contact_role, email, email_norm, email_status,
           status, variant, first_touch_at, is_test
         ) VALUES (
           $1, $2, $3, 'public_ig_directory', $4,
           $5, 'Founder', $6, $7, 'verified',
           $8, $9, $10, true
         ) RETURNING id`,
        [
          `Outbound Serum ${j}`,
          `outbound${j}.example`,
          `outboundserum${j}`,
          40 + (j % 25),
          `Founder ${j}`,
          `founder${j}@outbound${j}.example`,
          `founder${j}@outbound${j}.example`,
          status,
          variant,
          contacted ? new Date() : null,
        ]
      );

      if (contacted && variant) {
        await client.query(
          `INSERT INTO experiments (name, hypothesis, variant, subject_id, outcome)
           VALUES ('outbound_first_line_v1', 'Compare problem_led vs sample_offer_led over 2x25 targets', $1, $2, $3)`,
          [variant, targetRes.rows[0].id, status]
        );
      }
    }

    console.log(`[seed] Tier mix: hot=${hotCount}, warm=${warmCount}, cold=${coldCount}`);
  });

  console.log('[seed] Done! 300 test leads + 100 outbound targets seeded.');
  process.exit(0);
}

seed().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
