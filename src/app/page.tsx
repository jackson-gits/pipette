'use client';

import { FormEvent, useEffect, useState } from 'react';
import Script from 'next/script';
import { BUSINESS_CONFIG, SERVICES, ServiceId } from '@/config/business';
import { CheckCircle2, Clock, AlertCircle, ExternalLink } from 'lucide-react';

function readCookieJson(name: string): Record<string, unknown> {
  if (typeof document === 'undefined') return {};
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  if (!match) return {};
  try {
    return JSON.parse(decodeURIComponent(match[1]));
  } catch {
    return {};
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

interface SubmitResponse {
  ok: boolean;
  leadId: string;
  tier: string;
  totalScore: number;
  status: string;
  idempotentReplay: boolean;
  deduplicated: boolean;
  quickQuoteEligible: boolean;
  calcomBookingUrl: string;
  samplePaymentLink?: string;
  stripeSampleLink: string;
}

export default function QuoteFormPage() {
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  const [services, setServices] = useState<ServiceId[]>(['formulation_existing']);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [brandName, setBrandName] = useState('');
  const [brandStage, setBrandStage] = useState<'idea' | 'pre-launch' | 'live'>('pre-launch');
  const [hasFormula, setHasFormula] = useState(false);
  const [hasPackaging, setHasPackaging] = useState(false);
  const [expectedVolume, setExpectedVolume] = useState('100_500');
  const [timeline, setTimeline] = useState('within_3_months');
  const [budgetSignal, setBudgetSignal] = useState('ready_under_1l');
  const [region, setRegion] = useState('india');
  const [website, setWebsite] = useState('');
  const [instagram, setInstagram] = useState('');
  const [message, setMessage] = useState('');
  const [consentContact, setConsentContact] = useState(false);
  const [consentMarketing, setConsentMarketing] = useState(false);
  const [websiteConfirm, setWebsiteConfirm] = useState(''); // honeypot
  const [turnstileToken, setTurnstileToken] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);

  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';

  useEffect(() => {
    setIdempotencyKey(crypto.randomUUID());
    const w = window as unknown as { onPipetteTurnstile?: (token: string) => void };
    w.onPipetteTurnstile = (token: string) => setTurnstileToken(token);
  }, []);

  function toggleService(id: ServiceId) {
    setServices((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (services.length === 0) {
      setError('Please select at least one service.');
      return;
    }
    if (!consentContact) {
      setError('Please confirm consent to be contacted regarding this quote request.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey,
          name,
          email,
          phone: phone || null,
          brandName: brandName || null,
          website: website || null,
          instagram: instagram || null,
          brandStage,
          hasFormula,
          hasPackaging,
          expectedVolume,
          timeline,
          budgetSignal,
          region,
          services,
          message: message || null,
          consentContact,
          consentMarketing,
          consentTextVersion: BUSINESS_CONFIG.privacyVersion,
          anonymousId: readCookie('pipette_anon_id'),
          firstTouch: readCookieJson('pipette_first_touch'),
          lastTouch: readCookieJson('pipette_last_touch'),
          websiteConfirm,
          turnstileToken: turnstileToken || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Submission failed. Please review your fields.');
        return;
      }

      setResult(data as SubmitResponse);
      // Generate fresh idempotency key only after user starts a brand-new submission
    } catch {
      setError('Network error submitting request. Your key is preserved—try again safely.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8">
      {/* Left column: Value proposition & 5 services */}
      <section className="lg:col-span-5 space-y-6">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 border border-teal-200 px-3 py-1 text-xs font-medium text-teal-800">
            No-MOQ &amp; Low-MOQ Serum Manufacturing
          </span>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900">
            Launch or scale your skincare serum line without massive MOQs
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Tell us what stage your brand is at. Our pipeline scores fit in real time and connects
            qualified brands directly with our formulation and packaging specialists (9 AM – 9 PM IST).
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-700">
            Our Five Core Services
          </h2>
          <ul className="space-y-2.5 text-sm">
            {SERVICES.map((svc, idx) => (
              <li key={svc.id} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 last:border-0 last:pb-0">
                <span className="text-slate-800">
                  <strong className="font-semibold">{idx + 1}.</strong> {svc.label}
                </span>
                <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                  {svc.moqNote}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 leading-relaxed">
          <strong>Note on custom R&amp;D:</strong> We manufacture using our proven existing serum
          formulas or fill your supplied solution. Requests for bespoke R&amp;D formulas from scratch
          are outside our current scope.
        </div>
      </section>

      {/* Right column: Quote form or Confirmation */}
      <section className="lg:col-span-7">
        {result ? (
          <div className="rounded-2xl border border-emerald-200 bg-white p-8 shadow-sm space-y-5">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
              <div>
                <h2 className="text-xl font-bold text-slate-900">Quote Request Received</h2>
                <p className="text-xs text-slate-600 tabular-nums">
                  Lead ID: {result.leadId} &middot; Tier: <strong className="uppercase">{result.tier}</strong> ({result.totalScore}/100)
                </p>
              </div>
            </div>

            {result.status === 'review' ? (
              <p className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
                Your submission was saved and flagged for manual review before automated follow-up.
              </p>
            ) : (
              <p className="text-sm text-slate-700">
                We have logged your service selection and sent a confirmation email.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <a
                href={result.calcomBookingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Clock className="h-4 w-4" aria-hidden="true" />
                Book Consultation (Cal.com)
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>

              {result.quickQuoteEligible ? (
                <a
                  href={result.samplePaymentLink || result.stripeSampleLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Quick Quote / Paid Sample
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : null}
            </div>

            <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>Idempotency protected (double-clicks never create duplicate leads).</span>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setIdempotencyKey(crypto.randomUUID());
                }}
                className="text-teal-700 font-medium hover:underline"
              >
                Submit another request
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-semibold text-slate-900">Request a Quote</h2>
              <span className="text-xs text-slate-500 tabular-nums">Key: {idempotencyKey.slice(0, 8)}</span>
            </div>

            {error ? (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            {/* Services Multi-select */}
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-slate-800">
                Services interested in (select all that apply) *
              </legend>
              <div className="grid grid-cols-1 gap-2">
                {SERVICES.map((svc) => {
                  const checked = services.includes(svc.id);
                  return (
                    <label
                      key={svc.id}
                      className={`flex items-start gap-3 rounded-lg border p-3 text-sm cursor-pointer transition-colors ${
                        checked
                          ? 'border-teal-600 bg-teal-50/50 text-slate-900'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleService(svc.id)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span className="flex-1">{svc.label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Contact & Brand Info */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="name" className="block text-sm font-medium text-slate-700">
                  Full Name *
                </label>
                <input
                  id="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Sharma"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                  Work Email *
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="priya@glowbrand.in"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="phone" className="block text-sm font-medium text-slate-700">
                  Phone / WhatsApp
                </label>
                <input
                  id="phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="brandName" className="block text-sm font-medium text-slate-700">
                  Brand Name
                </label>
                <input
                  id="brandName"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="GlowBotanicals"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="website" className="block text-sm font-medium text-slate-700">
                  Website URL
                </label>
                <input
                  id="website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://glowbotanicals.in"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="instagram" className="block text-sm font-medium text-slate-700">
                  Instagram Handle
                </label>
                <input
                  id="instagram"
                  value={instagram}
                  onChange={(e) => setInstagram(e.target.value)}
                  placeholder="@glowbotanicals"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            {/* Qualification Signals */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="brandStage" className="block text-sm font-medium text-slate-700">
                  Brand Stage
                </label>
                <select
                  id="brandStage"
                  value={brandStage}
                  onChange={(e) => setBrandStage(e.target.value as 'idea' | 'pre-launch' | 'live')}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="live">Live (currently selling)</option>
                  <option value="pre-launch">Pre-launch (launching soon)</option>
                  <option value="idea">Idea stage</option>
                </select>
              </div>
              <div>
                <label htmlFor="expectedVolume" className="block text-sm font-medium text-slate-700">
                  Expected First Batch Volume
                </label>
                <select
                  id="expectedVolume"
                  value={expectedVolume}
                  onChange={(e) => setExpectedVolume(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="under_100">Under 100 units (No MOQ)</option>
                  <option value="100_500">100 – 500 units</option>
                  <option value="500_2000">500 – 2,000 units</option>
                  <option value="2000_plus">2,000+ units</option>
                </select>
              </div>
              <div>
                <label htmlFor="timeline" className="block text-sm font-medium text-slate-700">
                  Target Timeline
                </label>
                <select
                  id="timeline"
                  value={timeline}
                  onChange={(e) => setTimeline(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="within_3_months">Within 3 months</option>
                  <option value="3_to_6_months">3 to 6 months</option>
                  <option value="just_exploring">Just exploring (no timeline)</option>
                </select>
              </div>
              <div>
                <label htmlFor="region" className="block text-sm font-medium text-slate-700">
                  Shipping Region
                </label>
                <select
                  id="region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="india">India (Domestic)</option>
                  <option value="uae">UAE</option>
                  <option value="singapore">Singapore</option>
                  <option value="uk">UK</option>
                  <option value="other">Other International</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-6 text-sm">
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasFormula}
                  onChange={(e) => setHasFormula(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700"
                />
                I already have my own solution/formula
              </label>
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasPackaging}
                  onChange={(e) => setHasPackaging(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700"
                />
                I already have bottles/packaging
              </label>
            </div>

            <div>
              <label htmlFor="budgetSignal" className="block text-sm font-medium text-slate-700">
                Budget Readiness
              </label>
              <select
                id="budgetSignal"
                value={budgetSignal}
                onChange={(e) => setBudgetSignal(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="ready_50k_plus">Allocated budget (INR 50k+)</option>
                <option value="ready_under_1l">Sample / starter batch budget ready</option>
                <option value="none">Still figuring out budget</option>
              </select>
            </div>

            <div>
              <label htmlFor="message" className="block text-sm font-medium text-slate-700">
                Project Notes (bottle size, serum type, target launch)
              </label>
              <textarea
                id="message"
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Looking for 30ml Vitamin C / Niacinamide serum with matte dropper bottle and custom label..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            {/* Honeypot (hidden from human users) */}
            <div className="hidden" aria-hidden="true">
              <label htmlFor="websiteConfirm">Leave blank</label>
              <input
                id="websiteConfirm"
                tabIndex={-1}
                autoComplete="off"
                value={websiteConfirm}
                onChange={(e) => setWebsiteConfirm(e.target.value)}
              />
            </div>

            {/* Two explicit consent checkboxes (DPDP Act compliant) */}
            <div className="space-y-2.5 rounded-lg bg-slate-50 border border-slate-200 p-4 text-xs text-slate-700">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={consentContact}
                  onChange={(e) => setConsentContact(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
                />
                <span>
                  <strong>Required:</strong> I consent to {BUSINESS_CONFIG.name} contacting me via
                  email, phone, or WhatsApp regarding this quote request, per our{' '}
                  <a href="/privacy" className="underline text-teal-700">
                    Privacy Policy ({BUSINESS_CONFIG.privacyVersion})
                  </a>
                  .
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentMarketing}
                  onChange={(e) => setConsentMarketing(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700"
                />
                <span>
                  <strong>Optional:</strong> Send me formulation guides, sample availability updates,
                  and seasonal packaging offers. You can unsubscribe at any time.
                </span>
              </label>
            </div>

            {turnstileSiteKey ? (
              <div>
                <Script
                  src="https://challenges.cloudflare.com/turnstile/v0/api.js"
                  strategy="afterInteractive"
                />
                <div
                  className="cf-turnstile"
                  data-sitekey={turnstileSiteKey}
                  data-callback="onPipetteTurnstile"
                />
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors"
            >
              {submitting ? 'Submitting Quote Request...' : 'Request Quote & Check Fit'}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
