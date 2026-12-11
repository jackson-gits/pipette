import type { Metadata } from 'next';
import Script from 'next/script';
import { BUSINESS_CONFIG } from '@/config/business';
import { NavBar } from '@/components/NavBar';
import { TrackingBeacon } from '@/components/TrackingBeacon';
import './globals.css';

export const metadata: Metadata = {
  title: `${BUSINESS_CONFIG.name} — Serum Formulation & Packaging Pipeline`,
  description:
    'No-MOQ serum formulation, custom packaging, filling, and label design for skincare brands.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const gtmId = process.env.NEXT_PUBLIC_GTM_ID;
  const ga4Id = process.env.NEXT_PUBLIC_GA4_ID;
  const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const posthogHost = process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://app.posthog.com';

  return (
    <html lang="en">
      <body className="min-h-screen antialiased flex flex-col">
        {gtmId ? (
          <Script id="gtm-script" strategy="afterInteractive">
            {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','${gtmId}');`}
          </Script>
        ) : null}
        {ga4Id && !gtmId ? (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${ga4Id}`}
              strategy="afterInteractive"
            />
            <Script id="ga4-script" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${ga4Id}');`}
            </Script>
          </>
        ) : null}

        {posthogKey ? (
          <Script id="posthog-init" strategy="afterInteractive">
            {`!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]);t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}var u=t.createElement("script");u.type="text/javascript",u.crossOrigin="anonymous",u.async=!0,u.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js";var l=t.getElementsByTagName("script")[0];l.parentNode.insertBefore(u,l);var c=e;for(void 0!==a?c=e[a]=[]:a="posthog",c.people=c.people||[],c.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},c.people.toString=function(){return c.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys getSurveys getNextSurveyStep onSessionId setPersonProperties".split(" "),n=0;n<o.length;n++)g(c,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
posthog.init('${posthogKey}',{api_host:'${posthogHost}',person_profiles:'identified_only',capture_pageview:false,capture_pageleave:true});`}
          </Script>
        ) : null}
        <TrackingBeacon />
        <NavBar businessName={BUSINESS_CONFIG.name} />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white py-6 text-xs text-slate-600">
          <div className="mx-auto max-w-6xl px-4 flex flex-wrap items-center justify-between gap-4">
            <span>
              {BUSINESS_CONFIG.name} &middot; All DB timestamps in UTC, displayed &amp; SLA-scheduled in IST
            </span>
            <div className="flex items-center gap-4">
              <a href="/privacy" className="underline hover:text-slate-900">
                Privacy &amp; DPDP Notice ({BUSINESS_CONFIG.privacyVersion})
              </a>
              <a href="/admin" className="underline hover:text-slate-900">
                GTM Ops Console
              </a>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
