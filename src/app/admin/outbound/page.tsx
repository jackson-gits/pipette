'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { BUSINESS_CONFIG } from '@/config/business';
import { formatIST } from '@/lib/time';
import { Plus, Mail, ShieldAlert } from 'lucide-react';

interface OutboundTarget {
  id: string;
  brand_name: string;
  website_domain: string | null;
  list_source: string;
  fit_score: string;
  contact_name: string | null;
  email: string | null;
  email_status: string;
  status: 'target' | 'contacted' | 'replied' | 'suppressed';
  variant: 'problem_led' | 'sample_offer_led' | null;
  is_test: boolean;
}

interface SuppressionRow {
  email_or_domain: string;
  reason: string;
  added_at: string;
}

interface VariantStat {
  variant: string;
  contacted_n: number;
  replied_n: number;
  suppressed_n: number;
}

function buildFirstTouchDraft(t: OutboundTarget, variant: 'problem_led' | 'sample_offer_led'): string {
  const firstName = (t.contact_name || 'there').split(' ')[0];
  const opener =
    variant === 'sample_offer_led'
      ? `Noticed ${t.brand_name}'s serum range${t.website_domain ? ` (${t.website_domain})` : ''}—we can ship a no-MOQ stock base serum sample kit + label mockups in 4 days if you're testing new SKUs.`
      : `Quick question for ${t.brand_name}: when launching a new face/hair serum SKU, are high manufacturer MOQs slowing down your batch testing? We handle base serum formulation, filling, and label/carton design with zero MOQ.`;
  return `Hi ${firstName},\n\n${opener}\n\nI'm reaching out from ${BUSINESS_CONFIG.name}. Happy to send a quick catalog & sample breakdown—or just reply "no" and I won't follow up again.\n\nBest,\n${BUSINESS_CONFIG.name}`;
}

export default function OutboundPage() {
  const [targets, setTargets] = useState<OutboundTarget[]>([]);
  const [suppressionList, setSuppressionList] = useState<SuppressionRow[]>([]);
  const [variantStats, setVariantStats] = useState<VariantStat[]>([]);
  const [includeTest, setIncludeTest] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<OutboundTarget | null>(null);

  // Add outbound target form
  const [brandName, setBrandName] = useState('');
  const [websiteDomain, setWebsiteDomain] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [listSource, setListSource] = useState('instagram_skincare_directory');
  const [fitScore, setFitScore] = useState('52');
  const [variant, setVariant] = useState<'problem_led' | 'sample_offer_led'>('problem_led');
  const [supInput, setSupInput] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/outbound?includeTest=${includeTest}`);
    const data = await res.json();
    if (res.ok) {
      setTargets(data.targets || []);
      setVariantStats(data.variantStats || []);
      setSuppressionList(data.suppressionList || []);
    }
  }, [includeTest]);

  useEffect(() => {
    load();
  }, [load]);

  async function act(action: string, targetId: string, targetVariant?: string) {
    setFeedback(null);
    const res = await fetch('/api/outbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, targetId, variant: targetVariant }),
    });
    const d = await res.json();
    if (!res.ok) {
      setFeedback(d.error || 'Action failed');
    } else {
      setFeedback(
        action === 'log_reply' && d.leadId
          ? `Reply promoted to Lead ${d.leadId} via shared ingest.`
          : `Action ${action} recorded.`
      );
      load();
    }
  }

  async function handleAddTarget(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const res = await fetch('/api/outbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_target',
        brandName,
        websiteDomain: websiteDomain || undefined,
        contactName: contactName || undefined,
        email: email || undefined,
        listSource,
        fitScore: Number(fitScore || 45),
        variant,
        isTest: false,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setFeedback(typeof d.error === 'string' ? d.error : JSON.stringify(d.error));
    } else {
      setFeedback(`Added outbound target ${brandName} (${d.id}).`);
      setBrandName('');
      setWebsiteDomain('');
      setContactName('');
      setEmail('');
      load();
    }
  }

  async function handleAddSuppression(e: FormEvent) {
    e.preventDefault();
    if (!supInput.trim()) return;
    const res = await fetch('/api/outbound', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_suppression',
        emailOrDomain: supInput.trim(),
        suppressionReason: 'manual',
      }),
    });
    const d = await res.json();
    if (res.ok) {
      setFeedback(`Added ${d.emailOrDomain} to suppression_list.`);
      setSupInput('');
      load();
    } else {
      setFeedback(d.error || 'Failed to add suppression entry');
    }
  }

  const visibleTargets =
    statusFilter === 'all' ? targets : targets.filter((t) => t.status === statusFilter);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Outbound Target List &amp; 2&times;25 Experiment
          </h1>
          <p className="text-sm text-slate-600">
            Manual plain-text sends from authenticated domain (5–10/day). Suppression list holds{' '}
            <span className="tabular-nums font-semibold">{suppressionList.length}</span> entries.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter targets by status"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm"
          >
            <option value="all">All statuses ({targets.length})</option>
            <option value="target">target</option>
            <option value="contacted">contacted</option>
            <option value="replied">replied</option>
            <option value="suppressed">suppressed</option>
          </select>
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeTest}
              onChange={(e) => setIncludeTest(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
            Include test targets
          </label>
        </div>
      </div>

      {feedback ? (
        <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
          {feedback}
        </div>
      ) : null}

      {/* Add Target Form */}
      <form
        onSubmit={handleAddTarget}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
      >
        <h2 className="text-sm font-semibold text-slate-900">Add Researched Outbound Brand</h2>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-sm">
          <input
            required
            placeholder="Brand name *"
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
          <input
            placeholder="Domain (e.g. brand.in)"
            value={websiteDomain}
            onChange={(e) => setWebsiteDomain(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
          <input
            placeholder="Decision-maker name"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
          <input
            type="email"
            placeholder="Work email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
          <input
            placeholder="List source"
            value={listSource}
            onChange={(e) => setListSource(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
          <input
            type="number"
            min={0}
            max={70}
            placeholder="Fit score (0-70)"
            value={fitScore}
            onChange={(e) => setFitScore(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
          />
          <select
            value={variant}
            onChange={(e) => setVariant(e.target.value as 'problem_led' | 'sample_offer_led')}
            className="rounded-lg border border-slate-300 px-3 py-2 bg-white"
          >
            <option value="problem_led">problem_led</option>
            <option value="sample_offer_led">sample_offer_led</option>
          </select>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Target
          </button>
        </div>
      </form>

      {/* Variant Experiment Readout */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            First-Line Variant Experiment (counts reported when n &lt; 30)
          </h2>
          <span className="text-xs text-slate-500">
            Caveat: 2&times;25 targets cannot prove statistical significance; use for directional signal only.
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {variantStats.map((v) => {
            const showPct = v.contacted_n >= 30;
            const rate = showPct ? ` (${((v.replied_n / v.contacted_n) * 100).toFixed(1)}%)` : '';
            return (
              <div key={v.variant} className="rounded-lg border border-slate-200 p-4">
                <div className="text-xs font-semibold uppercase text-slate-500">{v.variant}</div>
                <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                  {v.replied_n} replies / {v.contacted_n} contacted{rate}
                </div>
                <div className="text-xs text-slate-600 tabular-nums">
                  Suppressed: {v.suppressed_n}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Plain-text First-Touch Draft Modal */}
      {draftTarget ? (
        <div className="rounded-xl border border-teal-300 bg-white p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Plain-Text First-Touch Draft — {draftTarget.brand_name} ({draftTarget.variant || 'problem_led'})
            </h2>
            <button
              type="button"
              onClick={() => setDraftTarget(null)}
              className="rounded border border-slate-300 px-2.5 py-1 text-xs text-slate-700"
            >
              Close
            </button>
          </div>
          <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 border border-slate-200 p-4 text-xs text-slate-800 font-mono">
            {buildFirstTouchDraft(draftTarget, draftTarget.variant || 'problem_led')}
          </pre>
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>
              Send manually from your authenticated domain (5–10/day), then click Log Touch.
            </span>
            <button
              type="button"
              onClick={() => {
                act('log_touch', draftTarget.id, draftTarget.variant || 'problem_led');
                setDraftTarget(null);
              }}
              className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800"
            >
              Confirm Sent &amp; Log Touch
            </button>
          </div>
        </div>
      ) : null}

      {/* Targets Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
            <tr>
              <th className="px-4 py-3">Brand</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3">Fit</th>
              <th className="px-4 py-3">Variant</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleTargets.map((t) => (
              <tr key={t.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5">
                  <div className="font-semibold text-slate-900">
                    {t.brand_name}
                    {t.is_test ? (
                      <span className="ml-1.5 text-[10px] rounded bg-slate-200 px-1.5 py-0.5 text-slate-700">
                        TEST
                      </span>
                    ) : null}
                  </div>
                  <div className="text-slate-500">
                    {t.website_domain || 'No domain'} &middot; {t.list_source}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  <div>{t.contact_name || 'Founder'}</div>
                  <div className="text-slate-500">
                    {t.email || '—'} ({t.email_status})
                  </div>
                </td>
                <td className="px-4 py-2.5 tabular-nums font-semibold">{Number(t.fit_score).toFixed(0)}</td>
                <td className="px-4 py-2.5 text-slate-700">{t.variant || '—'}</td>
                <td className="px-4 py-2.5">
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 font-semibold uppercase ${
                      t.status === 'replied'
                        ? 'bg-emerald-100 text-emerald-800'
                        : t.status === 'suppressed'
                          ? 'bg-rose-100 text-rose-800'
                          : t.status === 'contacted'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {t.status}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => setDraftTarget(t)}
                    title="Preview plain-text outreach draft"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Mail className="h-3 w-3" aria-hidden="true" />
                    Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => act('log_touch', t.id, t.variant || 'problem_led')}
                    className="rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Log Touch
                  </button>
                  <button
                    type="button"
                    onClick={() => act('log_reply', t.id)}
                    className="rounded border border-emerald-600 px-2 py-1 font-medium text-emerald-800 hover:bg-emerald-50"
                  >
                    Reply &rarr; Lead
                  </button>
                  <button
                    type="button"
                    onClick={() => act('log_bounce', t.id)}
                    className="rounded border border-rose-300 px-2 py-1 font-medium text-rose-700 hover:bg-rose-50"
                  >
                    Bounce
                  </button>
                  <button
                    type="button"
                    onClick={() => act('log_opt_out', t.id)}
                    className="rounded border border-rose-300 px-2 py-1 font-medium text-rose-700 hover:bg-rose-50"
                  >
                    Opt-out
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Suppression List */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-rose-700" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Suppression List (Checked Before Every Outbound &amp; Nurture Send)
            </h2>
          </div>
          <form onSubmit={handleAddSuppression} className="flex items-center gap-2">
            <input
              value={supInput}
              onChange={(e) => setSupInput(e.target.value)}
              placeholder="email or domain to block..."
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
            />
            <button
              type="submit"
              className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50"
            >
              Suppress
            </button>
          </form>
        </div>
        {suppressionList.length > 0 ? (
          <div className="flex flex-wrap gap-2 text-xs">
            {suppressionList.map((s) => (
              <span
                key={s.email_or_domain}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-900 tabular-nums"
              >
                <strong>{s.email_or_domain}</strong>
                <span>({s.reason})</span>
                <span className="text-rose-700">{formatIST(s.added_at)}</span>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">No suppressed emails or domains yet.</p>
        )}
      </div>
    </div>
  );
}
