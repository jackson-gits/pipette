import { BUSINESS_CONFIG } from '@/config/business';

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">
        Privacy Policy &amp; DPDP Act Notice ({BUSINESS_CONFIG.privacyVersion})
      </h1>
      <p className="text-sm text-slate-700 leading-relaxed">
        {BUSINESS_CONFIG.name} collects only the contact and project information you explicitly submit
        to prepare manufacturing quotes, dispatch samples, and schedule consultations.
      </p>
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 text-sm text-slate-700">
        <h2 className="font-semibold text-slate-900">What we record</h2>
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Contact details, brand metadata, and selected service interests.</li>
          <li>Consent version ({BUSINESS_CONFIG.privacyVersion}), timestamp (UTC), and salted IP hash.</li>
          <li>First-party attribution cookies (<code>pipette_anon_id</code>, first-touch, last-touch).</li>
        </ul>
        <h2 className="font-semibold text-slate-900 pt-2">Retention &amp; Erasure Rights</h2>
        <p>
          Cold and disqualified leads are automatically purged after {BUSINESS_CONFIG.coldRetentionDays} days.
          Under India&apos;s Digital Personal Data Protection (DPDP) Act, you may request complete deletion of
          your records across Postgres, HubSpot, Brevo, and Clay at any time.
        </p>
      </div>
    </div>
  );
}
