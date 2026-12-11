'use client';

import { useEffect, useState } from 'react';
import { EvalReport } from '@/lib/llm/eval';

interface AnalyticsPayload {
  includeTest: boolean;
  funnel: Array<{ stage: string; ord: number; reached: number; total_n: number }>;
  responseTimeByTier: Array<{ tier: string; median_minutes: number | null; n: number }>;
  enrichmentByProvider: Array<{
    provider: string;
    waterfall_step: number;
    attempts_n: number;
    hits_n: number;
    total_credits: number;
  }>;
  sourcePerformance: Array<{ source: string; leads_n: number; qualified_n: number }>;
  inboundVsOutbound: Array<{
    origin: string;
    leads_n: number;
    meetings_n: number;
    won_n: number;
    credits_used: number;
  }>;
  creditsPerQualified: {
    qualified_leads_n: number;
    total_credits: number;
    credits_per_qualified_lead: number;
  };
  llmEval: EvalReport;
  sessionsByDay: Array<{ day_ist: string; human_sessions_n: number; bot_sessions_n: number }>;
  cohorts: Array<{
    cohort_week_ist: string;
    cohort_n: number;
    reached_qualified: number;
    reached_booked: number;
    reached_sample: number;
    reached_won: number;
  }>;
  attributionComparison: Array<{
    model: string;
    channel_source: string;
    leads_n: number;
    won_n: number;
  }>;
  lostReasons: Array<{
    primary_service: string;
    source: string;
    lost_reason: string;
    n: number;
  }>;
  sampleRatesBySource: Array<{
    first_touch_source: string;
    leads_n: number;
    sample_requested_n: number;
    sample_sent_n: number;
  }>;
  outboundVariants: Array<{
    variant: string;
    contacted_n: number;
    replied_n: number;
    suppressed_n: number;
    meetings_n: number;
  }>;
}

export default function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [includeTest, setIncludeTest] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    fetch(`/api/analytics?includeTest=${includeTest}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Analytics error');
        return d;
      })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [includeTest]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Funnel SQL, Enrichment Waterfall &amp; LLM Evaluation
          </h1>
          <p className="text-sm text-slate-600">
            Counts &lsquo;reached at least stage N&rsquo; so skipped stages never distort conversion rates.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={includeTest}
            onChange={(e) => setIncludeTest(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-teal-700"
          />
          Include synthetic test data (<code>is_test = true</code>)
        </label>
      </div>

      {error ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          {error}
        </div>
      ) : null}

      {data ? (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Funnel Table */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Funnel Progression (Reached at least stage N)
              </h2>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Stage</th>
                    <th className="py-2">Reached (n)</th>
                    <th className="py-2">% of Total</th>
                    <th className="py-2">% of Prev</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {data.funnel.map((row, idx) => {
                    const pct = row.total_n > 0 ? ((row.reached / row.total_n) * 100).toFixed(1) : '0.0';
                    const prev = idx > 0 ? data.funnel[idx - 1].reached : 0;
                    const pctPrev = idx > 0 && prev > 0 ? `${((row.reached / prev) * 100).toFixed(1)}%` : '—';
                    return (
                      <tr key={row.stage}>
                        <td className="py-2 font-medium text-slate-900">{row.stage}</td>
                        <td className="py-2">{row.reached} / {row.total_n}</td>
                        <td className="py-2">{pct}%</td>
                        <td className="py-2">{pctPrev}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Enrichment Waterfall Hit Rate */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Enrichment Hit Rate &amp; Credits by Provider
                </h2>
                <span className="text-xs text-slate-600 tabular-nums">
                  {data.creditsPerQualified.credits_per_qualified_lead} cr / qualified (n={data.creditsPerQualified.qualified_leads_n})
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Step / Provider</th>
                    <th className="py-2">Hits / Attempts (n)</th>
                    <th className="py-2">Hit Rate</th>
                    <th className="py-2">Credits / Hit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {data.enrichmentByProvider.map((row) => {
                    const rate =
                      row.attempts_n > 0 ? ((row.hits_n / row.attempts_n) * 100).toFixed(1) : '0.0';
                    const crPerHit = row.hits_n > 0 ? (row.total_credits / row.hits_n).toFixed(2) : '—';
                    return (
                      <tr key={row.provider}>
                        <td className="py-2 font-medium text-slate-900">
                          {row.waterfall_step}. {row.provider}
                        </td>
                        <td className="py-2">
                          {row.hits_n} / {row.attempts_n}
                        </td>
                        <td className="py-2">{rate}%</td>
                        <td className="py-2">{crPerHit}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Inbound vs Outbound & Cost per Meeting */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Inbound vs Outbound &amp; Cost per Meeting Booked
              </h2>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Origin</th>
                    <th className="py-2">Leads (n)</th>
                    <th className="py-2">Meetings</th>
                    <th className="py-2">Won</th>
                    <th className="py-2">Credits / Meeting</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {data.inboundVsOutbound.map((r) => (
                    <tr key={r.origin}>
                      <td className="py-2 font-semibold capitalize">{r.origin}</td>
                      <td className="py-2">{r.leads_n}</td>
                      <td className="py-2">{r.meetings_n}</td>
                      <td className="py-2">{r.won_n}</td>
                      <td className="py-2">
                        {r.meetings_n > 0 ? (r.credits_used / r.meetings_n).toFixed(2) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Median Response Time */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Median Time to First Response by Tier
              </h2>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Tier</th>
                    <th className="py-2">Median (minutes)</th>
                    <th className="py-2">n</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {data.responseTimeByTier.map((r) => (
                    <tr key={r.tier}>
                      <td className="py-2 font-semibold uppercase">{r.tier}</td>
                      <td className="py-2">{r.median_minutes ?? '—'} min</td>
                      <td className="py-2">{r.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* LLM Held-Out Eval */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  LLM Blind Held-Out Accuracy &amp; Cohen&apos;s Kappa
                </h2>
                <span className="text-xs font-semibold tabular-nums text-teal-800">
                  n = {data.llmEval.n} &middot; &kappa; = {data.llmEval.cohensKappa} &middot; Agreement ={' '}
                  {(data.llmEval.agreement * 100).toFixed(1)}%
                </span>
              </div>
              <p className="text-xs text-slate-600">{data.llmEval.caveat}</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-1.5">Human \ Model</th>
                      <th className="py-1.5">high</th>
                      <th className="py-1.5">medium</th>
                      <th className="py-1.5">low</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(['high', 'medium', 'low'] as const).map((h) => (
                      <tr key={h}>
                        <td className="py-1.5 font-semibold">{h}</td>
                        <td>{data.llmEval.confusionMatrix[h].high}</td>
                        <td>{data.llmEval.confusionMatrix[h].medium}</td>
                        <td>{data.llmEval.confusionMatrix[h].low}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-1.5">Label</th>
                      <th className="py-1.5">Support (n)</th>
                      <th className="py-1.5">Precision</th>
                      <th className="py-1.5">Recall</th>
                      <th className="py-1.5">F1</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.llmEval.perLabel.map((row) => (
                      <tr key={row.label}>
                        <td className="py-1.5 font-semibold">{row.label}</td>
                        <td>{row.support}</td>
                        <td>{(row.precision * 100).toFixed(1)}%</td>
                        <td>{(row.recall * 100).toFixed(1)}%</td>
                        <td>{(row.f1 * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Source to Sample Requested & Sent */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Sample Requested &amp; Sent by First-Touch Source
              </h2>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">First-Touch Source</th>
                    <th className="py-2">Leads (n)</th>
                    <th className="py-2">Requested</th>
                    <th className="py-2">Sent/Won</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sampleRatesBySource.map((r) => (
                    <tr key={r.first_touch_source}>
                      <td className="py-2 font-medium text-slate-900">{r.first_touch_source}</td>
                      <td className="py-2">{r.leads_n}</td>
                      <td className="py-2">
                        {r.sample_requested_n} ({r.leads_n > 0 ? ((r.sample_requested_n / r.leads_n) * 100).toFixed(1) : '0.0'}%)
                      </td>
                      <td className="py-2">
                        {r.sample_sent_n} ({r.leads_n > 0 ? ((r.sample_sent_n / r.leads_n) * 100).toFixed(1) : '0.0'}%)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Own-Snippet Sessions by Day (IST) */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Own-Snippet Sessions / Day (IST, for GA4 &amp; PostHog Reconciliation)
              </h2>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Day (IST)</th>
                    <th className="py-2">Human Sessions (n)</th>
                    <th className="py-2">Bot Sessions Flagged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sessionsByDay.map((s) => (
                    <tr key={s.day_ist}>
                      <td className="py-2 font-medium">{s.day_ist}</td>
                      <td className="py-2">{s.human_sessions_n}</td>
                      <td className="py-2 text-slate-500">{s.bot_sessions_n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Weekly Cohorts */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Weekly Lead Cohorts (IST)</h2>
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Week</th>
                    <th className="py-2">n</th>
                    <th className="py-2">Qualified</th>
                    <th className="py-2">Booked</th>
                    <th className="py-2">Sample</th>
                    <th className="py-2">Won</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.cohorts.map((c) => (
                    <tr key={c.cohort_week_ist}>
                      <td className="py-2 font-medium">{c.cohort_week_ist}</td>
                      <td className="py-2">{c.cohort_n}</td>
                      <td className="py-2">{c.reached_qualified}</td>
                      <td className="py-2">{c.reached_booked}</td>
                      <td className="py-2">{c.reached_sample}</td>
                      <td className="py-2">{c.reached_won}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Lost Reasons & First vs Last Touch */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                First-Touch vs Last-Touch Attribution &amp; Lost Reasons
              </h2>
              <div className="space-y-3">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      <th className="py-1.5">Model</th>
                      <th className="py-1.5">Source</th>
                      <th className="py-1.5">Leads (n)</th>
                      <th className="py-1.5">Won</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.attributionComparison.slice(0, 8).map((a, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 font-medium">{a.model}</td>
                        <td className="py-1.5">{a.channel_source}</td>
                        <td className="py-1.5">{a.leads_n}</td>
                        <td className="py-1.5">{a.won_n}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {data.lostReasons.length > 0 ? (
                  <div className="pt-2 border-t border-slate-100 text-xs space-y-1">
                    <div className="font-semibold text-slate-800">Lost Reasons (Manual Monthly Review)</div>
                    {data.lostReasons.map((lr, idx) => (
                      <div key={idx} className="text-slate-600 tabular-nums">
                        {lr.lost_reason}: n={lr.n} ({lr.primary_service} / {lr.source})
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">No lost leads recorded for the selected filter.</p>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 leading-relaxed">
            <strong>What these numbers do and do not prove:</strong> Scoring weights (fit cap 70,
            engagement cap 30, 14-day half-life, Hot entry 65 / exit 55) are starting hypotheses until
            validated against real won/lost outcomes. Small-sample cohorts (especially when{' '}
            <code>n &lt; 30</code>) and the 2&times;25 outbound first-line experiment indicate directional
            signals only and cannot establish statistical significance.
          </div>
        </>
      ) : null}
    </div>
  );
}
