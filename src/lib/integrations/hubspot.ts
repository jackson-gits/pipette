import crypto from 'crypto';
import { isReservedTestEmail } from '../normalize';

export class HubSpotValidationError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HubSpotValidationError';
    this.status = status;
  }
}

export interface HubSpotLeadPayload {
  leadId: string;
  email: string;
  name: string;
  brandName?: string | null;
  phone?: string | null;
  tier: string;
  fitScore: number;
  engagementScore: number;
  totalScore: number;
  status: string;
  origin: string;
  source?: string | null;
  isTest?: boolean;
}

export const STATUS_TO_HUBSPOT_STAGE: Record<string, string> = {
  new: 'NEW',
  review: 'OPEN',
  qualified: 'IN_PROGRESS',
  consultation_booked: 'CONNECTED',
  sample_or_quote_sent: 'OPEN_DEAL',
  won: 'CONNECTED',
  lost: 'BAD_TIMING',
  disqualified: 'UNQUALIFIED',
  existing_client: 'CONNECTED',
};

export const STATUS_TO_HUBSPOT_LIFECYCLE: Record<string, string> = {
  new: 'lead',
  review: 'lead',
  qualified: 'salesqualifiedlead',
  consultation_booked: 'opportunity',
  sample_or_quote_sent: 'opportunity',
  won: 'customer',
  existing_client: 'customer',
  lost: 'lead',
  disqualified: 'other',
};

export const HUBSPOT_STAGE_TO_STATUS: Record<string, string> = {
  // HubSpot Contact hs_lead_status values (lowercased)
  new: 'new',
  open: 'review',
  in_progress: 'qualified',
  attempted_to_contact: 'qualified',
  connected: 'consultation_booked',
  open_deal: 'sample_or_quote_sent',
  bad_timing: 'lost',
  unqualified: 'disqualified',
  // Standard HubSpot Deal pipeline stages
  appointmentscheduled: 'new',
  qualifiedtobuy: 'qualified',
  presentationscheduled: 'consultation_booked',
  decisionmakerboughtin: 'sample_or_quote_sent',
  closedwon: 'won',
  closedlost: 'lost',
  // Portal Deal pipeline stage IDs
  '4743174867': 'new',
  '4743174868': 'consultation_booked',
  '4743174869': 'qualified',
  '4743174870': 'sample_or_quote_sent',
  '4743174871': 'sample_or_quote_sent',
};

export interface HubSpotVerifyOptions {
  method?: string;
  url?: string;
  timestamp?: string | null;
  isV3?: boolean;
}

/**
 * Verifies HubSpot webhook v3 (`x-hubspot-signature-v3`) or v1 (`x-hubspot-signature`) signature.
 */
export function verifyHubSpotSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret = process.env.HUBSPOT_CLIENT_SECRET,
  options?: HubSpotVerifyOptions
): boolean {
  if (!secret || !signatureHeader) return false;

  if (options?.isV3 && options.url && options.timestamp) {
    const ts = Number(options.timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
      return false;
    }
    const method = (options.method || 'POST').toUpperCase();
    const source = `${method}${options.url}${rawBody}${options.timestamp}`;
    const expectedV3 = crypto.createHmac('sha256', secret).update(source).digest('base64');
    const sigBuf = Buffer.from(signatureHeader, 'utf8');
    const expBuf = Buffer.from(expectedV3, 'utf8');
    if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
      return true;
    }
    return false;
  }

  const expected = crypto.createHash('sha256').update(secret + rawBody).digest('hex');
  const expectedHmac = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  return signatureHeader === expected || signatureHeader === expectedHmac;
}

/**
 * Performs HTTP call with exponential backoff when HubSpot returns 429 Too Many Requests.
 */
export async function fetchWith429Backoff(
  url: string,
  init: RequestInit,
  maxRetries = 3,
  baseDelayMs = 500,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetchImpl(url, init);
    if (res.status !== 429 || attempt >= maxRetries) {
      return res;
    }
    const retryAfterHeader = res.headers.get('retry-after');
    const retryDelay = retryAfterHeader
      ? Math.min(10_000, Number(retryAfterHeader) * 1000 || baseDelayMs)
      : baseDelayMs * Math.pow(2, attempt);
    attempt += 1;
    await new Promise((resolve) => setTimeout(resolve, retryDelay));
  }
}

/**
 * One-way score/tier sync from Postgres (source of truth for scores) to HubSpot.
 * Tagging with `gtm_sync_origin: postgres` prevents sync loops with inbound HubSpot webhooks.
 */
export async function syncLeadToHubSpot(
  payload: HubSpotLeadPayload,
  fetchImpl: typeof fetch = fetch
): Promise<{ hubspotId: string; sandbox?: boolean }> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token || payload.isTest || isReservedTestEmail(payload.email)) {
    return {
      hubspotId: `hs_sandbox_${payload.leadId.slice(0, 8)}`,
      sandbox: true,
    };
  }

  const [firstname, ...rest] = payload.name.trim().split(/\s+/);
  const lastname = rest.join(' ') || '-';

  const properties = {
    email: payload.email,
    firstname,
    lastname,
    company: payload.brandName || '',
    phone: payload.phone || '',
    gtm_tier: payload.tier,
    gtm_fit_score: String(payload.fitScore),
    gtm_engagement_score: String(payload.engagementScore),
    gtm_total_score: String(payload.totalScore),
    gtm_origin: payload.origin,
    gtm_source: payload.source || '',
    lifecyclestage: STATUS_TO_HUBSPOT_LIFECYCLE[payload.status] || 'lead',
    hs_lead_status: STATUS_TO_HUBSPOT_STAGE[payload.status] || 'NEW',
    gtm_sync_origin: 'postgres',
  };

  // Search existing contact by email
  const searchRes = await fetchImpl('https://api.hubapi.com/crm/v3/objects/contacts/search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filterGroups: [
        { filters: [{ propertyName: 'email', operator: 'EQ', value: payload.email }] },
      ],
    }),
  });

  if (!searchRes.ok) {
    throw new Error(`HubSpot search HTTP ${searchRes.status}`);
  }

  const searchData = (await searchRes.json()) as { results?: Array<{ id: string }> };
  const existingId = searchData.results?.[0]?.id;

  const url = existingId
    ? `https://api.hubapi.com/crm/v3/objects/contacts/${existingId}`
    : 'https://api.hubapi.com/crm/v3/objects/contacts';

  const upsertRes = await fetchWith429Backoff(
    url,
    {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ properties }),
    },
    3,
    500,
    fetchImpl
  );

  if (!upsertRes.ok) {
    const errText = await upsertRes.text();
    if (upsertRes.status >= 400 && upsertRes.status < 500 && upsertRes.status !== 429) {
      throw new HubSpotValidationError(
        upsertRes.status,
        `HubSpot upsert HTTP ${upsertRes.status}: ${errText}`
      );
    }
    throw new Error(`HubSpot upsert HTTP ${upsertRes.status}: ${errText}`);
  }

  const upserted = (await upsertRes.json()) as { id: string };
  return { hubspotId: upserted.id };
}

export async function deleteLeadFromHubSpot(hubspotId: string): Promise<{ deleted: boolean }> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token || hubspotId.startsWith('hs_sandbox_')) {
    return { deleted: true };
  }
  const res = await fetchWith429Backoff(`https://api.hubapi.com/crm/v3/objects/contacts/${hubspotId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  return { deleted: res.ok || res.status === 404 };
}

export interface HubSpotContactSnapshot {
  hubspotId: string;
  email: string | null;
  hsLeadStatus: string | null;
  lifecycleStage: string | null;
  lastModifiedMs: number;
}

/**
 * Reads current HubSpot Contact snapshots by HubSpot ID using Batch Read
 * (`POST /crm/v3/objects/contacts/batch/read`, up to 100 IDs per call).
 * Strongly consistent (no CRM search indexing delay) and uses `lastmodifieddate`.
 */
export async function fetchHubSpotContactsByIds(
  hubspotIds: string[],
  fetchImpl: typeof fetch = fetch
): Promise<HubSpotContactSnapshot[]> {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  const cleanIds = Array.from(
    new Set(hubspotIds.filter((id) => id && !id.startsWith('hs_sandbox_')))
  );
  if (!token || cleanIds.length === 0) return [];

  const snapshots: HubSpotContactSnapshot[] = [];
  for (let i = 0; i < cleanIds.length; i += 100) {
    const chunk = cleanIds.slice(i, i + 100);
    const res = await fetchWith429Backoff(
      'https://api.hubapi.com/crm/v3/objects/contacts/batch/read',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: chunk.map((id) => ({ id })),
          properties: ['email', 'hs_lead_status', 'lifecyclestage', 'lastmodifieddate'],
        }),
      },
      3,
      500,
      fetchImpl
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`HubSpot batch read HTTP ${res.status}: ${errText}`);
    }

    const data = (await res.json()) as {
      results?: Array<{
        id: string;
        updatedAt?: string;
        properties?: {
          email?: string;
          hs_lead_status?: string;
          lifecyclestage?: string;
          lastmodifieddate?: string;
        };
      }>;
    };

    for (const r of data.results || []) {
      const modRaw = r.properties?.lastmodifieddate || r.updatedAt;
      const modMs = modRaw ? Number(modRaw) || Date.parse(modRaw) : Date.now();
      snapshots.push({
        hubspotId: String(r.id),
        email: r.properties?.email || null,
        hsLeadStatus: r.properties?.hs_lead_status || null,
        lifecycleStage: r.properties?.lifecyclestage || null,
        lastModifiedMs: Number.isFinite(modMs) ? modMs : Date.now(),
      });
    }
  }

  return snapshots;
}

/**
 * Determines whether a polled HubSpot contact represents an external CRM change
 * compared to the current Postgres status, preventing sync loops.
 */
export function resolveHubSpotContactStatusUpdate(
  currentPgStatus: string,
  contact: Pick<HubSpotContactSnapshot, 'hsLeadStatus' | 'lifecycleStage'>
): { newStatus: string } | null {
  const lifecycle = (contact.lifecycleStage || '').toLowerCase();
  if (lifecycle === 'customer' && currentPgStatus !== 'won' && currentPgStatus !== 'existing_client') {
    return { newStatus: 'won' };
  }
  if (
    (lifecycle === 'salesqualifiedlead' || lifecycle === 'marketingqualifiedlead') &&
    (currentPgStatus === 'new' || currentPgStatus === 'review')
  ) {
    return { newStatus: 'qualified' };
  }

  const hsStatusUpper = (contact.hsLeadStatus || '').trim().toUpperCase();
  if (!hsStatusUpper) return null;

  const expectedFromPg = STATUS_TO_HUBSPOT_STAGE[currentPgStatus] || 'NEW';
  if (hsStatusUpper === expectedFromPg) {
    return null;
  }

  const mapped = HUBSPOT_STAGE_TO_STATUS[hsStatusUpper.toLowerCase()];
  if (!mapped || mapped === currentPgStatus) {
    return null;
  }

  return { newStatus: mapped };
}
