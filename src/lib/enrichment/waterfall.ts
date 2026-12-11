import { EnrichmentProvider, EnrichmentStepResult, EnrichmentSubject } from './types';
import { ownChecksProvider } from './own-checks';

function makeClayProvider(): EnrichmentProvider {
  return {
    name: 'clay',
    async enrich(subject) {
      const webhookUrl = process.env.CLAY_WEBHOOK_URL;
      if (webhookUrl) {
        const clayAuth = process.env.CLAY_API_KEY;
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-clay-webhook-idempotency-key': subject.subjectId,
            ...(clayAuth ? { 'x-clay-webhook-auth': clayAuth } : {}),
          },
          body: JSON.stringify(subject),
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return {
            provider: 'clay',
            hit: false,
            creditsUsed: 0,
            raw: { mode: 'webhook', status: res.status, error: errText.slice(0, 300) },
          };
        }

        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        const verifiedEmail =
          typeof data.email === 'string'
            ? data.email
            : typeof data.verifiedEmail === 'string'
              ? data.verifiedEmail
              : null;
        return {
          provider: 'clay',
          hit: Boolean(verifiedEmail),
          creditsUsed: verifiedEmail ? 1 : 0,
          verifiedEmail,
          contactName: typeof data.contactName === 'string' ? data.contactName : null,
          contactRole: typeof data.contactRole === 'string' ? data.contactRole : null,
          raw: { mode: 'webhook', queued: !verifiedEmail, ...data },
        };
      }
      // Sandbox fallback when Clay key is not configured
      const hasDomain = Boolean(subject.websiteDomain);
      return {
        provider: 'clay',
        hit: hasDomain && Boolean(subject.email),
        creditsUsed: hasDomain ? 1 : 0,
        verifiedEmail: subject.email ?? null,
        raw: { mode: 'sandbox', domain: subject.websiteDomain ?? null },
      };
    },
  };
}

function makeApolloProvider(): EnrichmentProvider {
  return {
    name: 'apollo',
    async enrich(subject) {
      const apiKey = process.env.APOLLO_API_KEY;
      if (apiKey && subject.websiteDomain) {
        const res = await fetch('https://api.apollo.io/v1/mixed_people/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
          body: JSON.stringify({ q_organization_domains: subject.websiteDomain, page: 1, per_page: 1 }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return {
            provider: 'apollo',
            hit: false,
            creditsUsed: 0,
            raw: { status: res.status, error: errText.slice(0, 300) },
          };
        }
        const data = (await res.json()) as { people?: Array<{ email?: string; name?: string; title?: string }> };
        const person = data.people?.[0];
        return {
          provider: 'apollo',
          hit: Boolean(person?.email),
          creditsUsed: 1,
          verifiedEmail: person?.email ?? null,
          contactName: person?.name ?? null,
          contactRole: person?.title ?? null,
          raw: data as Record<string, unknown>,
        };
      }
      return {
        provider: 'apollo',
        hit: false,
        creditsUsed: 0,
        raw: { mode: 'sandbox', skipped: !apiKey },
      };
    },
  };
}

function makeHunterProvider(): EnrichmentProvider {
  return {
    name: 'hunter',
    async enrich(subject) {
      const apiKey = process.env.HUNTER_API_KEY;
      if (apiKey && subject.websiteDomain) {
        const url = `https://api.hunter.io/v2/domain-search?domain=${encodeURIComponent(
          subject.websiteDomain
        )}&api_key=${encodeURIComponent(apiKey)}&limit=1`;
        const res = await fetch(url);
        const data = (await res.json()) as {
          data?: { emails?: Array<{ value?: string; first_name?: string; last_name?: string; position?: string }> };
        };
        const first = data.data?.emails?.[0];
        return {
          provider: 'hunter',
          hit: Boolean(first?.value),
          creditsUsed: 1,
          verifiedEmail: first?.value ?? null,
          contactName: first ? `${first.first_name || ''} ${first.last_name || ''}`.trim() : null,
          contactRole: first?.position ?? null,
          raw: data as Record<string, unknown>,
        };
      }
      return {
        provider: 'hunter',
        hit: false,
        creditsUsed: 0,
        raw: { mode: 'sandbox', skipped: !apiKey },
      };
    },
  };
}

export interface WaterfallResult {
  steps: EnrichmentStepResult[];
  verifiedEmail: string | null;
  websiteReachable: boolean;
  instagramPresent: boolean;
  websiteSummary: string | null;
  instagramBio: string | null;
  totalCredits: number;
}

/**
 * Fixed enrichment waterfall: own checks -> Clay -> Apollo -> Hunter.
 * Paid providers run only if cheap filter passes and stop at the first verified email hit.
 */
export async function runEnrichmentWaterfall(
  subject: EnrichmentSubject,
  options?: {
    passesCheapFilter?: boolean;
    providers?: EnrichmentProvider[];
  }
): Promise<WaterfallResult> {
  const passesCheapFilter = options?.passesCheapFilter ?? true;
  const providers = options?.providers ?? [
    ownChecksProvider,
    makeClayProvider(),
    makeApolloProvider(),
    ...(process.env.HUNTER_API_KEY ? [makeHunterProvider()] : []),
  ];

  const steps: EnrichmentStepResult[] = [];
  let verifiedEmail: string | null = subject.email ?? null;
  let websiteReachable = false;
  let instagramPresent = false;
  let websiteSummary: string | null = null;
  let instagramBio: string | null = null;
  let totalCredits = 0;

  for (let i = 0; i < providers.length; i++) {
    const provider = providers[i];
    if (i > 0 && !passesCheapFilter) {
      break;
    }

    const res = await provider.enrich(subject);
    const step: EnrichmentStepResult = { ...res, waterfallStep: i + 1 };
    steps.push(step);
    totalCredits += step.creditsUsed;

    if (step.websiteReachable) websiteReachable = true;
    if (step.instagramPresent) instagramPresent = true;
    if (step.websiteSummary) websiteSummary = step.websiteSummary;
    if (step.instagramBio) instagramBio = step.instagramBio;

    if (i > 0 && step.hit && step.verifiedEmail) {
      verifiedEmail = step.verifiedEmail;
      break;
    }
  }

  return {
    steps,
    verifiedEmail,
    websiteReachable,
    instagramPresent,
    websiteSummary,
    instagramBio,
    totalCredits,
  };
}
