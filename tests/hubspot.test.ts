import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  fetchHubSpotContactsByIds,
  HUBSPOT_STAGE_TO_STATUS,
  HubSpotValidationError,
  resolveHubSpotContactStatusUpdate,
  syncLeadToHubSpot,
  verifyHubSpotSignature,
} from '@/lib/integrations/hubspot';

describe('HubSpot integration', () => {
  it('maps Postgres lead statuses to valid Contact hs_lead_status values', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/contacts/search')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      capturedBodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(JSON.stringify({ id: 'hs_contact_1' }), { status: 200 });
    }) as typeof fetch;

    const prev = process.env.HUBSPOT_ACCESS_TOKEN;
    process.env.HUBSPOT_ACCESS_TOKEN = 'pat-test-token';
    try {
      await syncLeadToHubSpot(
        {
          leadId: '11111111-1111-1111-1111-111111111111',
          email: 'founder@serumbrand.in',
          name: 'Riya Mehta',
          brandName: 'Serum Co',
          tier: 'hot',
          fitScore: 60,
          engagementScore: 10,
          totalScore: 70,
          status: 'qualified',
          origin: 'inbound',
          source: 'google_organic',
        },
        mockFetch
      );
    } finally {
      if (prev === undefined) delete process.env.HUBSPOT_ACCESS_TOKEN;
      else process.env.HUBSPOT_ACCESS_TOKEN = prev;
    }

    expect(capturedBodies).toHaveLength(1);
    const props = capturedBodies[0].properties as Record<string, string>;
    expect(props.hs_lead_status).toBe('IN_PROGRESS');
    expect(props.gtm_sync_origin).toBe('postgres');
    expect(props.lifecyclestage).toBe('salesqualifiedlead');
  });

  it('verifies HubSpot v1 and v3 signatures and rejects invalid or stale signatures', () => {
    const secret = 'test-client-secret';
    const rawBody = JSON.stringify([{ eventId: 1, objectId: 99, propertyName: 'hs_lead_status', propertyValue: 'CONNECTED' }]);

    const v1 = crypto.createHash('sha256').update(secret + rawBody).digest('hex');
    expect(verifyHubSpotSignature(rawBody, v1, secret)).toBe(true);
    expect(verifyHubSpotSignature(rawBody, 'wrong', secret)).toBe(false);

    const url = 'https://example.trycloudflare.com/api/webhooks/hubspot';
    const ts = String(Date.now());
    const v3 = crypto
      .createHmac('sha256', secret)
      .update(`POST${url}${rawBody}${ts}`)
      .digest('base64');
    expect(
      verifyHubSpotSignature(rawBody, v3, secret, { method: 'POST', url, timestamp: ts, isV3: true })
    ).toBe(true);

    const staleTs = String(Date.now() - 10 * 60 * 1000);
    expect(
      verifyHubSpotSignature(rawBody, v3, secret, { method: 'POST', url, timestamp: staleTs, isV3: true })
    ).toBe(false);
  });

  it('maps both hs_lead_status and Deal stage IDs back to Postgres statuses', () => {
    expect(HUBSPOT_STAGE_TO_STATUS.connected).toBe('consultation_booked');
    expect(HUBSPOT_STAGE_TO_STATUS.bad_timing).toBe('lost');
    expect(HUBSPOT_STAGE_TO_STATUS.closedwon).toBe('won');
    expect(HUBSPOT_STAGE_TO_STATUS['4743174868']).toBe('consultation_booked');
  });

  it('resolves external HubSpot polling updates without looping on matching statuses', () => {
    // Matching state -> no-op
    expect(
      resolveHubSpotContactStatusUpdate('qualified', {
        hsLeadStatus: 'IN_PROGRESS',
        lifecycleStage: 'salesqualifiedlead',
      })
    ).toBeNull();

    // Even when won shares CONNECTED with consultation_booked, matching expected status is a no-op
    expect(
      resolveHubSpotContactStatusUpdate('won', {
        hsLeadStatus: 'CONNECTED',
        lifecycleStage: 'customer',
      })
    ).toBeNull();

    // External rep update in HubSpot UI -> updates Postgres
    expect(
      resolveHubSpotContactStatusUpdate('qualified', {
        hsLeadStatus: 'CONNECTED',
        lifecycleStage: 'salesqualifiedlead',
      })
    ).toEqual({ newStatus: 'consultation_booked' });

    // Lifecycle promotion to salesqualifiedlead from new/review -> qualified
    expect(
      resolveHubSpotContactStatusUpdate('new', {
        hsLeadStatus: 'NEW',
        lifecycleStage: 'salesqualifiedlead',
      })
    ).toEqual({ newStatus: 'qualified' });

    // Lifecycle promotion to customer -> won
    expect(
      resolveHubSpotContactStatusUpdate('consultation_booked', {
        hsLeadStatus: 'CONNECTED',
        lifecycleStage: 'customer',
      })
    ).toEqual({ newStatus: 'won' });
  });

  it('fetches HubSpot contacts by IDs via Service Key batch read', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              id: '609316670147',
              properties: {
                email: 'founder@serum.example',
                hs_lead_status: 'CONNECTED',
                lifecyclestage: 'lead',
                lastmodifieddate: '2026-11-29T09:41:17.444Z',
              },
            },
          ],
        }),
        { status: 200 }
      )) as typeof fetch;

    const prev = process.env.HUBSPOT_ACCESS_TOKEN;
    process.env.HUBSPOT_ACCESS_TOKEN = 'pat-test-token';
    try {
      const contacts = await fetchHubSpotContactsByIds(['609316670147', 'hs_sandbox_123'], mockFetch);
      expect(contacts).toEqual([
        {
          hubspotId: '609316670147',
          email: 'founder@serum.example',
          hsLeadStatus: 'CONNECTED',
          lifecycleStage: 'lead',
          lastModifiedMs: Date.parse('2026-11-29T09:41:17.444Z'),
        },
      ]);
    } finally {
      if (prev === undefined) delete process.env.HUBSPOT_ACCESS_TOKEN;
      else process.env.HUBSPOT_ACCESS_TOKEN = prev;
    }
  });

  it('skips live HubSpot API for synthetic test leads and throws HubSpotValidationError on HTTP 400', async () => {
    let called = false;
    const neverFetch = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const prev = process.env.HUBSPOT_ACCESS_TOKEN;
    process.env.HUBSPOT_ACCESS_TOKEN = 'pat-test-token';
    try {
      const sandboxRes = await syncLeadToHubSpot(
        {
          leadId: '11111111-1111-1111-1111-111111111111',
          email: 'founder99@outbound99.example',
          name: 'Test Lead',
          tier: 'warm',
          fitScore: 45,
          engagementScore: 0,
          totalScore: 45,
          status: 'qualified',
          origin: 'outbound',
        },
        neverFetch
      );
      expect(called).toBe(false);
      expect(sandboxRes.sandbox).toBe(true);

      const badFetch = (async (url: string | URL | Request) => {
        if (String(url).includes('/contacts/search')) {
          return new Response(JSON.stringify({ results: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ message: 'INVALID_EMAIL' }), { status: 400 });
      }) as typeof fetch;

      await expect(
        syncLeadToHubSpot(
          {
            leadId: '22222222-2222-2222-2222-222222222222',
            email: 'bad@realdomain.in',
            name: 'Bad Email',
            tier: 'warm',
            fitScore: 45,
            engagementScore: 0,
            totalScore: 45,
            status: 'qualified',
            origin: 'inbound',
          },
          badFetch
        )
      ).rejects.toBeInstanceOf(HubSpotValidationError);
    } finally {
      if (prev === undefined) delete process.env.HUBSPOT_ACCESS_TOKEN;
      else process.env.HUBSPOT_ACCESS_TOKEN = prev;
    }
  });
});
