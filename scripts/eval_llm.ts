import './load-env';
import { query } from '../src/db/client';
import { evaluateQualification, FitLabel } from '../src/lib/llm/eval';
import { qualifyLeadWithLLM } from '../src/lib/llm/client';

async function runLiveRequalification(heldoutOnly: boolean) {
  const rows = await query<{
    qual_id: string;
    lead_id: string;
    brand_name: string | null;
    brand_stage: string | null;
    has_formula: boolean;
    has_packaging: boolean;
    expected_volume: string | null;
    timeline: string | null;
    budget_signal: string | null;
    region: string | null;
    services: string[] | null;
    message: string | null;
    label_set: string;
    human_label: FitLabel;
  }>(
    `SELECT q.id AS qual_id, q.lead_id, q.label_set, q.human_label,
            l.brand_name, l.brand_stage, l.has_formula, l.has_packaging,
            l.expected_volume, l.timeline, l.budget_signal, l.region,
            s.services, s.message
     FROM qualification q
     JOIN leads l ON l.id = q.lead_id
     LEFT JOIN LATERAL (
       SELECT services, message FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at DESC LIMIT 1
     ) s ON true
     WHERE q.human_label IS NOT NULL
       AND ($1::boolean = false OR q.label_set = 'heldout')
     ORDER BY q.label_set, q.created_at`,
    [heldoutOnly]
  );

  console.log(`Re-evaluating ${rows.rows.length} blind-labeled leads using LLM_PROVIDER=${process.env.LLM_PROVIDER || 'mock'}...`);
  let fallbackCount = 0;
  let totalLatency = 0;

  for (let idx = 0; idx < rows.rows.length; idx++) {
    const r = rows.rows[idx];
    const input = {
      brandName: r.brand_name,
      brandStage: r.brand_stage,
      services: r.services || [],
      hasFormula: r.has_formula,
      hasPackaging: r.has_packaging,
      expectedVolume: r.expected_volume,
      timeline: r.timeline,
      budgetSignal: r.budget_signal,
      region: r.region,
      message: r.message,
    };

    let res = await qualifyLeadWithLLM(input, { websiteReachable: r.brand_stage === 'live' });
    if (res.usedFallback && (process.env.LLM_PROVIDER || 'mock') !== 'mock') {
      // Back off if Gemini free-tier RPM limit was hit, then retry once
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      res = await qualifyLeadWithLLM(input, { websiteReachable: r.brand_stage === 'live' });
    }

    if (res.usedFallback) fallbackCount += 1;
    totalLatency += res.latencyMs;

    await query(
      `UPDATE qualification
       SET model = $2, prompt_version = $3, output = $4::jsonb, latency_ms = $5, created_at = now()
       WHERE id = $1`,
      [r.qual_id, res.model, res.promptVersion, JSON.stringify(res.output), res.latencyMs]
    );

    if ((idx + 1) % 6 === 0 || idx === rows.rows.length - 1) {
      console.log(`  Processed ${idx + 1}/${rows.rows.length} (last model: ${res.model}, ${res.latencyMs}ms)`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }

  console.log(
    `Live re-evaluation complete: avg latency=${Math.round(totalLatency / Math.max(1, rows.rows.length))}ms, fallbacks=${fallbackCount}`
  );
}

async function main() {
  if (process.argv.includes('--live')) {
    await runLiveRequalification(process.argv.includes('--heldout'));
  }

  const res = await query<{ human_label: FitLabel; model_label: FitLabel; model: string }>(
    `SELECT human_label, output->>'icp_fit' AS model_label, model
     FROM qualification
     WHERE human_label IS NOT NULL AND label_set = 'heldout'`
  );

  const report = evaluateQualification(
    res.rows.map((r) => ({ humanLabel: r.human_label, modelLabel: r.model_label }))
  );
  const models = Array.from(new Set(res.rows.map((r) => r.model)));

  console.log('=== LLM Qualification Held-Out Evaluation ===');
  console.log(`Models:          ${models.join(', ')}`);
  console.log(`Sample size (n): ${report.n}`);
  console.log(`Agreement:       ${(report.agreement * 100).toFixed(2)}%`);
  console.log(`Cohen's Kappa:   ${report.cohensKappa}`);
  console.log('Confusion Matrix (rows=human, cols=model):');
  console.table(report.confusionMatrix);
  console.log('Per-label metrics:');
  console.table(report.perLabel);
  console.log(`Caveat: ${report.caveat}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
