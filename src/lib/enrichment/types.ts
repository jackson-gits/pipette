export type EnrichmentProviderName = 'own_checks' | 'clay' | 'apollo' | 'hunter';

export interface EnrichmentSubject {
  subjectId: string;
  subjectType: 'lead' | 'target';
  email?: string | null;
  website?: string | null;
  websiteDomain?: string | null;
  instagram?: string | null;
  brandName?: string | null;
}

export interface EnrichmentStepResult {
  provider: EnrichmentProviderName;
  waterfallStep: number;
  hit: boolean;
  creditsUsed: number;
  verifiedEmail?: string | null;
  websiteReachable?: boolean;
  instagramPresent?: boolean;
  websiteSummary?: string | null;
  instagramBio?: string | null;
  contactName?: string | null;
  contactRole?: string | null;
  raw: Record<string, unknown>;
}

export interface EnrichmentProvider {
  readonly name: EnrichmentProviderName;
  enrich(subject: EnrichmentSubject): Promise<Omit<EnrichmentStepResult, 'waterfallStep'>>;
}
