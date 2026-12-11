'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

/** PostHog capture helper — no-ops when PostHog is not loaded. */
function phCapture(event: string, properties?: Record<string, unknown>) {
  try {
    const w = window as unknown as {
      posthog?: { capture: (e: string, p?: Record<string, unknown>) => void };
    };
    w.posthog?.capture(event, properties);
  } catch {
    // PostHog not loaded — ignore
  }
}

export function TrackingBeacon() {
  const pathname = usePathname();

  useEffect(() => {
    // Skip admin pages from visitor funnel count
    if (pathname.startsWith('/admin')) return;

    const anonymousId = getCookie('pipette_anon_id') || crypto.randomUUID();
    const sp = new URLSearchParams(window.location.search);

    // 1️⃣ Write session to DB (Item 11 — sessions table write)
    fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anonymousId,
        landingPage: pathname,
        referrer: document.referrer || null,
        utmSource: sp.get('utm_source'),
        utmMedium: sp.get('utm_medium'),
        utmCampaign: sp.get('utm_campaign'),
      }),
    }).catch(() => {});

    // 2️⃣ Mirror page view to GTM dataLayer if present
    const w = window as unknown as { dataLayer?: Array<Record<string, unknown>> };
    if (Array.isArray(w.dataLayer)) {
      w.dataLayer.push({
        event: 'pipette_pageview',
        page_path: pathname,
        anonymous_id: anonymousId,
      });
    }

    // 3️⃣ PostHog page-view (key set via NEXT_PUBLIC_POSTHOG_KEY)
    phCapture('$pageview', {
      $current_url: window.location.href,
      anonymous_id: anonymousId,
      utm_source: sp.get('utm_source'),
      utm_medium: sp.get('utm_medium'),
      utm_campaign: sp.get('utm_campaign'),
    });
  }, [pathname]);

  return null;
}
