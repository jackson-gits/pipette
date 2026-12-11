'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, Database, Server, AlertTriangle, ArrowRight } from 'lucide-react';

interface HealthState {
  status: string;
  postgres: boolean;
  redis: boolean;
  worker?: { alive: boolean; lastBeatAt: string | null };
  sentryConfigured?: boolean;
}

interface AnalyticsSummary {
  includeTest: boolean;
  visitorToLead: { visitors_n: number; leads_n: number };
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
  unresolvedDlq: number;
  jobAudit: Array<{ queue: string; status: string; count: number }>;
}

export default function AdminOverviewPage() {
  const [health, setHealth] = useState<HealthState | null>(null);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [includeTest, setIncludeTest] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ status: 'down', postgres: false, redis: false }));
  }, []);

  useEffect(() => {
    setError(null);
    fetch(`/api/analytics?includeTest=${includeTest}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load analytics');
        return d;
      })
      .then(setSummary)
      .catch((e) => setError(e.message));
  }, [includeTest]);

  const v2lRate =
    summary && summary.visitorToLead.visitors_n > 0
      ? ((summary.visitorToLead.leads_n / summary.visitorToLead.visitors_n) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">GTM Pipeline Command Center</h1>
          <p className="text-sm text-slate-600">
            Real leads only by default. Every rate displays sample size <code>n</code>.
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

      {/* Infrastructure Health */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Database className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <div>
              <div className="text-xs text-slate-500">Postgres System of Record</div>
              <div className="font-semibold text-slate-900">
                {health ? (health.postgres ? 'Connected' : 'Offline') : 'Checking...'}
              </div>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
              health?.postgres
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-rose-100 text-rose-800'
            }`}
          >
            {health?.postgres ? 'Healthy' : 'Down'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Server className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <div>
              <div className="text-xs text-slate-500">Redis / BullMQ Queue</div>
              <div className="font-semibold text-slate-900">
                {health ? (health.redis ? 'Connected' : 'Fallback: ingest_log') : 'Checking...'}
              </div>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
              health?.redis
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-900'
            }`}
          >
            {health?.redis ? 'Online' : 'Degraded'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Activity className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <div>
              <div className="text-xs text-slate-500">BullMQ Worker &amp; Sentry</div>
              <div className="font-semibold text-slate-900">
                {health?.worker?.alive ? 'Worker Alive' : 'Worker Offline'}
              </div>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
              health?.worker?.alive
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-900'
            }`}
          >
            {health?.sentryConfigured ? 'Sentry On' : 'Local Log'}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <div>
              <div className="text-xs text-slate-500">Unresolved Dead Letters</div>
              <div className="font-semibold text-slate-900 tabular-nums">
                {summary ? summary.unresolvedDlq : '—'}
              </div>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
              (summary?.unresolvedDlq ?? 0) === 0
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-rose-100 text-rose-800'
            }`}
          >
            {(summary?.unresolvedDlq ?? 0) === 0 ? 'Clear' : 'Action Needed'}
          </span>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>Database note:</strong> {error}. Start Postgres &amp; Redis via{' '}
          <code>docker compose up -d</code> and run <code>npm run db:migrate &amp;&amp; npm run db:seed</code>.
        </div>
      ) : null}

      {/* Top Metrics */}
      {summary ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Visitor to Quote-Request Rate
            </div>
            <div className="text-3xl font-bold text-slate-900 tabular-nums">{v2lRate}%</div>
            <div className="text-xs text-slate-600 tabular-nums">
              n = {summary.visitorToLead.visitors_n} non-bot visitors &rarr;{' '}
              {summary.visitorToLead.leads_n} leads
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Credits / Qualified Lead
            </div>
            <div className="text-3xl font-bold text-slate-900 tabular-nums">
              {summary.creditsPerQualified.credits_per_qualified_lead}
            </div>
            <div className="text-xs text-slate-600 tabular-nums">
              {summary.creditsPerQualified.total_credits.toFixed(1)} credits across n ={' '}
              {summary.creditsPerQualified.qualified_leads_n} qualified
            </div>
          </div>

          {summary.inboundVsOutbound.map((row) => (
            <div key={row.origin} className="rounded-xl border border-slate-200 bg-white p-5 space-y-1">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Origin: {row.origin}
              </div>
              <div className="text-3xl font-bold text-slate-900 tabular-nums">
                {row.leads_n} <span className="text-sm font-normal text-slate-500">leads</span>
              </div>
              <div className="text-xs text-slate-600 tabular-nums">
                Meetings: {row.meetings_n} &middot; Won: {row.won_n} &middot; Credits:{' '}
                {row.credits_used.toFixed(1)}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Job Audit Mirror */}
      {summary && summary.jobAudit.length > 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">BullMQ Job Audit Mirror</h2>
          <div className="flex flex-wrap gap-2">
            {summary.jobAudit.map((j) => (
              <span
                key={`${j.queue}-${j.status}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs tabular-nums"
              >
                <strong className="text-slate-800">{j.queue}</strong>
                <span className="text-slate-600">{j.status}:</span>
                <span className="font-semibold text-slate-900">{j.count}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {/* Navigation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            href: '/admin/leads',
            title: 'Leads & Manual Entry',
            desc: 'Inspect tiers, Stage 5 sample/quote, intent signals, review queue & DPDP deletion.',
          },
          {
            href: '/admin/scoring',
            title: 'Weight Tuning Simulator',
            desc: 'Adjust fit weights live and preview how lead scores and tiers re-rank.',
          },
          {
            href: '/admin/outbound',
            title: 'Outbound (100 Targets)',
            desc: 'Log manual sends, check suppression_list, run 2x25 variant experiment.',
          },
          {
            href: '/admin/analytics',
            title: 'Funnel SQL & Eval Lab',
            desc: 'Stage conversion, cohorts, attribution, enrichment hit rates, LLM kappa & sessions.',
          },
        ].map((card) => (
          <Link
            key={card.href}
            href={card.href}
            className="group rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-600 transition-colors flex flex-col justify-between gap-4"
          >
            <div>
              <div className="flex items-center gap-2 font-semibold text-slate-900 group-hover:text-teal-700">
                <Activity className="h-4 w-4 text-teal-700" aria-hidden="true" />
                {card.title}
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">{card.desc}</p>
            </div>
            <div className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
              Open module <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
