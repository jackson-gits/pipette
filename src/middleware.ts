import { NextRequest, NextResponse } from 'next/server';

const BOT_UA_PATTERN =
  /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|curl|wget|python-requests|axios|go-http-client/i;

export function middleware(req: NextRequest) {
  const res = NextResponse.next();

  // Only set attribution cookies on page views, skip static assets & API routes
  if (
    req.nextUrl.pathname.startsWith('/api') ||
    req.nextUrl.pathname.startsWith('/_next')
  ) {
    return res;
  }

  const ua = req.headers.get('user-agent') || '';
  const isBot = BOT_UA_PATTERN.test(ua);

  let anonymousId = req.cookies.get('pipette_anon_id')?.value;
  const isNewSession = !anonymousId;
  if (!anonymousId) {
    anonymousId = crypto.randomUUID();
    res.cookies.set('pipette_anon_id', anonymousId, {
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  const sp = req.nextUrl.searchParams;
  const touchPayload = {
    utm_source: sp.get('utm_source') || null,
    utm_medium: sp.get('utm_medium') || null,
    utm_campaign: sp.get('utm_campaign') || null,
    referrer: req.headers.get('referer') || null,
    landing_page: req.nextUrl.pathname,
    ts: new Date().toISOString(),
  };

  if (!req.cookies.get('pipette_first_touch')?.value) {
    res.cookies.set('pipette_first_touch', JSON.stringify(touchPayload), {
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  // Always update last-touch when UTMs are present or on first visit
  if (isNewSession || touchPayload.utm_source || touchPayload.utm_medium || touchPayload.utm_campaign) {
    res.cookies.set('pipette_last_touch', JSON.stringify(touchPayload), {
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 90,
    });
  }

  res.headers.set('x-pipette-is-bot', isBot ? '1' : '0');
  return res;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
