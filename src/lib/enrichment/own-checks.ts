import dns from 'dns/promises';
import { EnrichmentProvider, EnrichmentSubject } from './types';
import { extractWebsiteDomain, normalizeInstagramHandle } from '../normalize';

async function checkWebsiteReachable(domain: string, timeoutMs = 3000): Promise<{
  reachable: boolean;
  statusCode?: number;
  title?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://${domain}`, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'PipetteGTMCheck/1.0' },
    });
    const text = await res.text();
    const titleMatch = text.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
    return {
      reachable: res.status >= 200 && res.status < 400,
      statusCode: res.status,
      title: titleMatch?.[1]?.trim(),
    };
  } catch {
    return { reachable: false };
  } finally {
    clearTimeout(timer);
  }
}

async function checkDomainDns(domain: string): Promise<boolean> {
  try {
    const records = await dns.resolveAny(domain);
    return records.length > 0;
  } catch {
    return false;
  }
}

export const ownChecksProvider: EnrichmentProvider = {
  name: 'own_checks',
  async enrich(subject: EnrichmentSubject) {
    const domain = subject.websiteDomain || extractWebsiteDomain(subject.website);
    const igHandle = normalizeInstagramHandle(subject.instagram);

    let websiteReachable = false;
    let dnsActive = false;
    let websiteTitle: string | undefined;

    if (domain) {
      const [webRes, dnsRes] = await Promise.all([
        checkWebsiteReachable(domain),
        checkDomainDns(domain),
      ]);
      websiteReachable = webRes.reachable;
      dnsActive = dnsRes;
      websiteTitle = webRes.title;
    }

    const instagramPresent = Boolean(igHandle && igHandle.length >= 2);
    const hit = websiteReachable || instagramPresent || dnsActive;

    return {
      provider: 'own_checks',
      hit,
      creditsUsed: 0,
      websiteReachable,
      instagramPresent,
      websiteSummary: websiteTitle ? `Website title: ${websiteTitle}` : null,
      instagramBio: instagramPresent ? `Instagram handle @${igHandle} present` : null,
      raw: {
        domain,
        dnsActive,
        websiteReachable,
        websiteTitle: websiteTitle ?? null,
        igHandle,
        instagramPresent,
      },
    };
  },
};
