'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { SERVICES } from '@/config/business';
import { formatIST } from '@/lib/time';
import { Trash2, Check, Send, Eye, Sparkles, XCircle } from 'lucide-react';

interface LeadRow {
  id: string;
  created_at: string;
  name: string;
  email: string;
  brand_name: string | null;
  origin: string;
  channel: string;
  status: string;
  tier: 'hot' | 'warm' | 'cold';
  fit_score: string;
  engagement_score: string;
  total_score: string;
  contacted_at: string | null;
  hubspot_id: string | null;
  lost_reason: string | null;
  services: string[];
  is_test: boolean;
}

interface ReviewItem {
  id: string;
  lead_id: string;
  matched_lead_id: string;
  lead_brand: string | null;
  lead_email: string;
  matched_brand: string | null;
  matched_email: string;
  similarity: string;
}

interface LeadDetail {
  lead: Record<string, unknown>;
  submissions: Array<{ id: string; services: string[]; message: string | null; created_at: string }>;
  qualifications: Array<{ model: string; prompt_version: string; output: Record<string, unknown>; latency_ms: number }>;
  enrichments: Array<{ provider: string; waterfall_step: number; hit: boolean; credits_used: string; raw: Record<string, unknown> }>;
  signals: Array<{ id: string; type: string; evidence_url: string; points: string; expires_at: string }>;
  events: Array<{ id: string; type: string; occurred_at: string; payload: Record<string, unknown> }>;
  stageHistory: Array<{ stage: string; entered_at: string; changed_by: string }>;
}

export default function AdminLeadsPage() {
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [reviewQueue, setReviewQueue] = useState<ReviewItem[]>([]);
  const [includeTest, setIncludeTest] = useState(false);
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Manual /addlead state
  const [mName, setMName] = useState('');
  const [mEmail, setMEmail] = useState('');
  const [mBrand, setMBrand] = useState('');
  const [mChannel, setMChannel] = useState<'whatsapp' | 'instagram_dm' | 'referral'>('whatsapp');
  const [mService, setMService] = useState('formulation_existing');

  // Modals / Inspector
  const [sampleModalLead, setSampleModalLead] = useState<LeadRow | null>(null);
  const [sampleType, setSampleType] = useState<'free' | 'paid'>('paid');
  const [sampleFee, setSampleFee] = useState('999');
  const [shippingAddress, setShippingAddress] = useState('');
  const [quoteAmount, setQuoteAmount] = useState('45000');

  const [lostModalLead, setLostModalLead] = useState<LeadRow | null>(null);
  const [lostReason, setLostReason] = useState<'no_budget' | 'unresponsive' | 'went_elsewhere' | 'timing' | 'other'>('no_budget');

  const [signalModalLead, setSignalModalLead] = useState<LeadRow | null>(null);
  const [signalType, setSignalType] = useState<'new_launch' | 'new_store' | 'active_ads' | 'hiring'>('new_launch');
  const [evidenceUrl, setEvidenceUrl] = useState('https://instagram.com/');

  const [detail, setDetail] = useState<LeadDetail | null>(null);

  const loadLeads = useCallback(async () => {
    setError(null);
    try {
      const params = new URLSearchParams({
        includeTest: String(includeTest),
        ...(tierFilter !== 'all' ? { tier: tierFilter } : {}),
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
      });
      const res = await fetch(`/api/leads?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Load failed');
      setLeads(data.leads || []);
      setReviewQueue(data.reviewQueue || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Database error');
    }
  }, [includeTest, tierFilter, statusFilter, searchQuery]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  async function inspectLead(leadId: string) {
    setError(null);
    const res = await fetch(`/api/leads?leadId=${leadId}`);
    const data = await res.json();
    if (res.ok) {
      setDetail(data as LeadDetail);
    } else {
      setError(data.error || 'Failed to inspect lead');
    }
  }

  async function handleManualAdd(e: FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    setError(null);
    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: mName,
        email: mEmail,
        brandName: mBrand,
        channel: mChannel,
        services: [mService],
        brandStage: 'pre-launch',
        expectedVolume: '100_500',
        timeline: 'within_3_months',
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMsg(`Manual lead added: ${data.leadId} (${String(data.tier).toUpperCase()})`);
      setMName('');
      setMEmail('');
      setMBrand('');
      loadLeads();
    } else {
      setError(JSON.stringify(data.error));
    }
  }

  async function patchLead(payload: Record<string, unknown>, msg?: string) {
    setError(null);
    const res = await fetch('/api/leads', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await res.json();
    if (res.ok) {
      if (msg) setStatusMsg(msg);
      loadLeads();
    } else {
      setError(typeof d.error === 'string' ? d.error : JSON.stringify(d.error));
    }
  }

  async function handleSampleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!sampleModalLead) return;
    await patchLead(
      {
        leadId: sampleModalLead.id,
        action: 'mark_sample_sent',
        sampleType,
        sampleFee: sampleType === 'paid' ? Number(sampleFee || 0) : 0,
        shippingAddress: shippingAddress.trim() || undefined,
        quoteAmount: quoteAmount ? Number(quoteAmount) : undefined,
      },
      `Stage 5 (sample/quote sent) recorded for ${sampleModalLead.name}`
    );
    setSampleModalLead(null);
    setShippingAddress('');
  }

  async function handleLostSubmit(e: FormEvent) {
    e.preventDefault();
    if (!lostModalLead) return;
    await patchLead(
      {
        leadId: lostModalLead.id,
        action: 'mark_lost',
        lostReason,
      },
      `Marked ${lostModalLead.name} as lost (${lostReason})`
    );
    setLostModalLead(null);
  }

  async function handleSignalSubmit(e: FormEvent) {
    e.preventDefault();
    if (!signalModalLead) return;
    await patchLead(
      {
        leadId: signalModalLead.id,
        action: 'add_signal',
        signalType,
        evidenceUrl,
      },
      `Added intent signal (${signalType}) and queued score refresh for ${signalModalLead.name}`
    );
    setSignalModalLead(null);
  }

  async function handleDelete(leadId: string) {
    const res = await fetch('/api/leads/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ leadId }),
    });
    const d = await res.json();
    if (res.ok) {
      setStatusMsg(`DPDP Delete completed for ${leadId}`);
      if (detail?.lead?.id === leadId) setDetail(null);
      loadLeads();
    } else {
      setError(d.error || 'Delete failed');
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Leads, Manual Entry &amp; Review Queue</h1>
          <p className="text-sm text-slate-600">
            Showing <span className="tabular-nums font-medium">{leads.length}</span> leads (timestamps in IST)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, email, brand..."
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          />
          <select
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value)}
            aria-label="Filter by tier"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
          >
            <option value="all">All tiers</option>
            <option value="hot">Hot</option>
            <option value="warm">Warm</option>
            <option value="cold">Cold</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
          >
            <option value="all">All statuses</option>
            <option value="new">new</option>
            <option value="review">review</option>
            <option value="qualified">qualified</option>
            <option value="consultation_booked">consultation_booked</option>
            <option value="sample_or_quote_sent">sample_or_quote_sent</option>
            <option value="won">won</option>
            <option value="disqualified">disqualified</option>
            <option value="lost">lost</option>
          </select>
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeTest}
              onChange={(e) => setIncludeTest(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
            Include test
          </label>
        </div>
      </div>

      {statusMsg ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {statusMsg}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
          {error}
        </div>
      ) : null}

      {/* Manual /addlead Path */}
      <form
        onSubmit={handleManualAdd}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
      >
        <h2 className="text-sm font-semibold text-slate-900">
          Manual Entry Path (WhatsApp / Instagram DM / Referral)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
          <input
            required
            placeholder="Contact name"
            value={mName}
            onChange={(e) => setMName(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            required
            type="email"
            placeholder="Email"
            value={mEmail}
            onChange={(e) => setMEmail(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <input
            placeholder="Brand name"
            value={mBrand}
            onChange={(e) => setMBrand(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <select
            value={mChannel}
            onChange={(e) => setMChannel(e.target.value as 'whatsapp' | 'instagram_dm' | 'referral')}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="whatsapp">WhatsApp</option>
            <option value="instagram_dm">Instagram DM</option>
            <option value="referral">Referral</option>
          </select>
          <select
            value={mService}
            onChange={(e) => setMService(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            {SERVICES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shortLabel}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            Add Lead
          </button>
        </div>
      </form>

      {/* Near-Duplicate Review Queue */}
      {reviewQueue.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-amber-950">
            Near-Duplicate Review Queue (pg_trgm similarity)
          </h2>
          <div className="space-y-2">
            {reviewQueue.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-amber-200 p-3 text-xs"
              >
                <span>
                  <strong>{item.lead_brand}</strong> ({item.lead_email}) vs{' '}
                  <strong>{item.matched_brand}</strong> ({item.matched_email}) &middot; Similarity:{' '}
                  <span className="tabular-nums font-semibold">
                    {(Number(item.similarity) * 100).toFixed(0)}%
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    patchLead(
                      { leadId: item.lead_id, action: 'resolve_review', reviewId: item.id },
                      'Near-duplicate pair marked reviewed'
                    )
                  }
                  className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Mark Reviewed
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Lead Inspector Drawer */}
      {detail ? (
        <div className="rounded-xl border border-teal-300 bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Lead Inspector: {String(detail.lead.name)} ({String(detail.lead.brand_name || 'No brand')})
              </h2>
              <p className="text-xs text-slate-600 tabular-nums">
                ID: {String(detail.lead.id)} &middot; HubSpot:{' '}
                {String(detail.lead.hubspot_id || 'Pending sync')} &middot; Created:{' '}
                {formatIST(String(detail.lead.created_at))}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDetail(null)}
              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="rounded-lg bg-slate-50 p-3 space-y-1.5">
              <div className="font-semibold text-slate-900">LLM Qualification</div>
              {detail.qualifications[0] ? (
                <>
                  <div>Model: <code>{detail.qualifications[0].model}</code></div>
                  <div>Fit: <strong>{String(detail.qualifications[0].output.icp_fit)}</strong> &middot; Conf: <span className="tabular-nums">{String(detail.qualifications[0].output.confidence)}</span></div>
                  <div className="text-slate-700">{String(detail.qualifications[0].output.summary)}</div>
                </>
              ) : (
                <div className="text-slate-500">No LLM output recorded yet.</div>
              )}
            </div>
            <div className="rounded-lg bg-slate-50 p-3 space-y-1.5">
              <div className="font-semibold text-slate-900">Enrichment Waterfall</div>
              {detail.enrichments.length > 0 ? (
                detail.enrichments.map((enr, idx) => (
                  <div key={idx} className="tabular-nums">
                    {enr.waterfall_step}. {enr.provider}: {enr.hit ? 'HIT' : 'MISS'} ({Number(enr.credits_used)} cr)
                  </div>
                ))
              ) : (
                <div className="text-slate-500">No enrichment steps recorded yet.</div>
              )}
            </div>
            <div className="rounded-lg bg-slate-50 p-3 space-y-1.5">
              <div className="font-semibold text-slate-900">Stage History &amp; Signals</div>
              {detail.stageHistory.map((sh, idx) => (
                <div key={idx} className="tabular-nums">
                  {sh.stage} ({sh.changed_by}) &middot; {formatIST(sh.entered_at)}
                </div>
              ))}
              {detail.signals.map((sig) => (
                <div key={sig.id} className="text-teal-800">
                  Signal: {sig.type} (+{sig.points})
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Leads Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
            <tr>
              <th className="px-4 py-3">Lead / Brand</th>
              <th className="px-4 py-3">Origin &amp; Created (IST)</th>
              <th className="px-4 py-3">Tier / Score</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Contacted</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <div className="font-semibold text-slate-900">
                    {l.name}{' '}
                    {l.is_test ? (
                      <span className="ml-1 text-[10px] rounded bg-slate-200 px-1.5 py-0.5 text-slate-700">
                        TEST
                      </span>
                    ) : null}
                  </div>
                  <div className="text-slate-600">
                    {l.brand_name || 'No brand'} &middot; {l.email}
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-700">
                  <div>{l.origin} / {l.channel}</div>
                  <div className="text-slate-500 tabular-nums">{formatIST(l.created_at)}</div>
                </td>
                <td className="px-4 py-3 tabular-nums">
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 font-semibold uppercase mr-2 ${
                      l.tier === 'hot'
                        ? 'bg-rose-100 text-rose-800'
                        : l.tier === 'warm'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {l.tier}
                  </span>
                  <span className="font-semibold text-slate-900">{Number(l.total_score).toFixed(0)}</span>
                  <span className="text-slate-500">
                    {' '}
                    ({Number(l.fit_score).toFixed(0)}+{Number(l.engagement_score).toFixed(0)})
                  </span>
                </td>
                <td className="px-4 py-3 font-medium text-slate-800">
                  <div>{l.status}</div>
                  {l.lost_reason ? <div className="text-[11px] text-rose-700">{l.lost_reason}</div> : null}
                </td>
                <td className="px-4 py-3 tabular-nums text-slate-600">
                  {l.contacted_at ? formatIST(l.contacted_at) : 'Pending'}
                </td>
                <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                  <button
                    type="button"
                    title="Inspect Lead"
                    onClick={() => inspectLead(l.id)}
                    className="inline-flex items-center rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-100"
                  >
                    <Eye className="h-3 w-3" aria-hidden="true" />
                  </button>
                  {l.status === 'review' ? (
                    <button
                      type="button"
                      onClick={() =>
                        patchLead({ leadId: l.id, action: 'approve_review' }, `Approved ${l.name} to qualified`)
                      }
                      className="rounded border border-emerald-600 px-2 py-1 font-medium text-emerald-800 hover:bg-emerald-50"
                    >
                      Approve
                    </button>
                  ) : null}
                  {!l.contacted_at ? (
                    <button
                      type="button"
                      onClick={() =>
                        patchLead({ leadId: l.id, action: 'mark_contacted' }, `Marked ${l.name} contacted`)
                      }
                      className="inline-flex items-center gap-1 rounded border border-teal-600 px-2 py-1 font-medium text-teal-800 hover:bg-teal-50"
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Contacted
                    </button>
                  ) : null}
                  <button
                    type="button"
                    title="Add 90-day intent signal"
                    onClick={() => setSignalModalLead(l)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    Signal
                  </button>
                  <button
                    type="button"
                    onClick={() => setSampleModalLead(l)}
                    className="rounded border border-slate-300 px-2 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Stage 5
                  </button>
                  <button
                    type="button"
                    title="Mark Lost"
                    onClick={() => setLostModalLead(l)}
                    className="inline-flex items-center rounded border border-amber-300 px-2 py-1 text-amber-900 hover:bg-amber-50"
                  >
                    <XCircle className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    title="DPDP Deletion Runbook"
                    onClick={() => handleDelete(l.id)}
                    className="inline-flex items-center rounded border border-rose-200 px-2 py-1 text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Stage 5 Sample/Quote Modal */}
      {sampleModalLead ? (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSampleSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Stage 5: Sample / Quote Sent ({sampleModalLead.name})
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Sample Type</label>
                <select
                  value={sampleType}
                  onChange={(e) => setSampleType(e.target.value as 'free' | 'paid')}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="paid">Paid sample</option>
                  <option value="free">Free sample</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Sample Fee (INR)</label>
                <input
                  type="number"
                  min={0}
                  disabled={sampleType === 'free'}
                  value={sampleType === 'free' ? '0' : sampleFee}
                  onChange={(e) => setSampleFee(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
                />
              </div>
            </div>
            <div className="text-xs">
              <label className="block font-medium text-slate-700">Quote Amount (INR)</label>
              <input
                type="number"
                min={0}
                value={quoteAmount}
                onChange={(e) => setQuoteAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
              />
            </div>
            <div className="text-xs">
              <label className="block font-medium text-slate-700">Shipping Address</label>
              <textarea
                rows={2}
                value={shippingAddress}
                onChange={(e) => setShippingAddress(e.target.value)}
                placeholder="Street, city, PIN code..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSampleModalLead(null)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Save Stage 5
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Mark Lost Modal */}
      {lostModalLead ? (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleLostSubmit}
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Mark Lead Lost ({lostModalLead.name})
            </h3>
            <div className="text-xs">
              <label className="block font-medium text-slate-700">Lost Reason (for monthly review)</label>
              <select
                value={lostReason}
                onChange={(e) =>
                  setLostReason(
                    e.target.value as 'no_budget' | 'unresponsive' | 'went_elsewhere' | 'timing' | 'other'
                  )
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                <option value="no_budget">no_budget</option>
                <option value="unresponsive">unresponsive</option>
                <option value="went_elsewhere">went_elsewhere</option>
                <option value="timing">timing</option>
                <option value="other">other</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLostModalLead(null)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
              >
                Confirm Lost
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Add Intent Signal Modal */}
      {signalModalLead ? (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSignalSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Add Intent Signal (90-day expiry) — {signalModalLead.name}
            </h3>
            <div className="text-xs">
              <label className="block font-medium text-slate-700">Signal Type</label>
              <select
                value={signalType}
                onChange={(e) =>
                  setSignalType(e.target.value as 'new_launch' | 'new_store' | 'active_ads' | 'hiring')
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                <option value="new_launch">New launch in last 60d (+5)</option>
                <option value="new_store">New store (+5)</option>
                <option value="active_ads">Active ads / weekly IG (+3)</option>
                <option value="hiring">Hiring brand/ecom roles (+2)</option>
              </select>
            </div>
            <div className="text-xs">
              <label className="block font-medium text-slate-700">Evidence URL *</label>
              <input
                type="url"
                required
                value={evidenceUrl}
                onChange={(e) => setEvidenceUrl(e.target.value)}
                placeholder="https://instagram.com/p/..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSignalModalLead(null)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Add Signal &amp; Rescore
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
