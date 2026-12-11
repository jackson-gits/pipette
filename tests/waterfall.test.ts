import { afterEach, describe, expect, it, vi } from 'vitest';
import { runEnrichmentWaterfall } from '../src/lib/enrichment/waterfall';
import { EnrichmentProvider } from '../src/lib/enrichment/types';

describe('enrichment waterfall', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it('skips Hunter when HUNTER_API_KEY is unset and delegates waterfall inside Clay', async () => {
    process.env.CLAY_WEBHOOK_URL = 'https://api.clay.com/v3/sources/webhook/test';
    process.env.CLAY_API_KEY = 'clay_scoped_test_token';
    delete process.env.APOLLO_API_KEY;
    delete process.env.HUNTER_API_KEY;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ recordId: 'rec_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const noopOwnChecks: EnrichmentProvider = {
      name: 'own_checks',
      async enrich() {
        return {
          provider: 'own_checks',
          hit: true,
          creditsUsed: 0,
          websiteReachable: true,
          raw: { websiteReachable: true },
        };
      },
    };

    // Default runEnrichmentWaterfall skips Hunter when HUNTER_API_KEY is empty
    const result = await runEnrichmentWaterfall(
      {
        subjectId: '11111111-1111-4111-8111-111111111111',
        subjectType: 'lead',
        websiteDomain: 'glowserum.example',
      },
      { passesCheapFilter: true }
    );

    expect(result.steps.map((s) => s.provider)).toEqual(['own_checks', 'clay', 'apollo']);
    const clayCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).startsWith('https://api.clay.com/')
    );
    expect(clayCall).toBeDefined();
    const headers = (clayCall?.[1] as RequestInit)?.headers as Record<string, string>;
    expect(headers['x-clay-webhook-auth']).toBe('clay_scoped_test_token');
    expect(headers['x-clay-webhook-idempotency-key']).toBe('11111111-1111-4111-8111-111111111111');
    expect(noopOwnChecks.name).toBe('own_checks');
  });

  it('stops waterfall immediately when Clay returns a verified email synchronously', async () => {
    process.env.CLAY_WEBHOOK_URL = 'https://api.clay.com/v3/sources/webhook/test';
    process.env.APOLLO_API_KEY = 'apollo_test_key';
    delete process.env.HUNTER_API_KEY;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ email: 'founder@glowserum.example', contactName: 'Asha' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const ownChecksStub: EnrichmentProvider = {
      name: 'own_checks',
      async enrich() {
        return { provider: 'own_checks', hit: true, creditsUsed: 0, raw: {} };
      },
    };

    const result = await runEnrichmentWaterfall(
      {
        subjectId: '22222222-2222-4222-8222-222222222222',
        subjectType: 'lead',
        websiteDomain: 'glowserum.example',
      },
      {
        passesCheapFilter: true,
        providers: [
          ownChecksStub,
          {
            name: 'clay',
            async enrich() {
              const res = await fetch(process.env.CLAY_WEBHOOK_URL!, { method: 'POST' });
              const data = (await res.json()) as { email: string };
              return { provider: 'clay', hit: true, creditsUsed: 1, verifiedEmail: data.email, raw: data };
            },
          },
          {
            name: 'apollo',
            async enrich() {
              throw new Error('Apollo should not run after Clay hit');
            },
          },
        ],
      }
    );

    expect(result.verifiedEmail).toBe('founder@glowserum.example');
    expect(result.steps.map((s) => s.provider)).toEqual(['own_checks', 'clay']);
  });
});
