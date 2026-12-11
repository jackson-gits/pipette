import { BUSINESS_CONFIG, SERVICE_MAP, ServiceId } from '@/config/business';

export type Tier = 'hot' | 'warm' | 'cold';
export type BrandStage = 'idea' | 'pre-launch' | 'live';

export interface ScoringWeights {
  servicePoints: Record<ServiceId, number>;
  bundleBonusPerExtra: number;
  bundleBonusCap: number;
  brandStagePoints: Record<BrandStage, number>;
  volumeInRangePoints: number;
  timelineWithin3Months: number;
  timeline3To6Months: number;
  budgetSignalPoints: number;
  verifiedReachablePoints: number;
  serviceableRegionPoints: number;
  signalPoints: Record<'new_launch' | 'new_store' | 'active_ads' | 'hiring', number>;
  engagementPoints: {
    emailOpened: number;
    emailOpenedCap: number;
    linkClicked: number;
    linkClickedCap: number;
    servicesRevisit: number;
    replied: number;
    booked: number;
  };
  halfLifeDays: number;
  fitCap: number;
  engagementCap: number;
  negatives: {
    bouncedOrUnreachable: number;
    exploringNoTimeline: number;
  };
  hysteresis: {
    hotEnter: number;
    hotExit: number;
    warmEnter: number;
  };
}

export const DEFAULT_WEIGHTS: ScoringWeights = {
  servicePoints: {
    formulation_existing: SERVICE_MAP.get('formulation_existing')!.fitPoints,
    packaging_custom: SERVICE_MAP.get('packaging_custom')!.fitPoints,
    filling_client_solution: SERVICE_MAP.get('filling_client_solution')!.fitPoints,
    label_carton_design: SERVICE_MAP.get('label_carton_design')!.fitPoints,
    label_stamping: SERVICE_MAP.get('label_stamping')!.fitPoints,
  },
  bundleBonusPerExtra: 3,
  bundleBonusCap: 6,
  brandStagePoints: {
    live: 15,
    'pre-launch': 8,
    idea: 2,
  },
  volumeInRangePoints: 10,
  timelineWithin3Months: 10,
  timeline3To6Months: 5,
  budgetSignalPoints: 5,
  verifiedReachablePoints: 5,
  serviceableRegionPoints: 5,
  signalPoints: {
    new_launch: 5,
    new_store: 5,
    active_ads: 3,
    hiring: 2,
  },
  engagementPoints: {
    emailOpened: 1,
    emailOpenedCap: 2,
    linkClicked: 4,
    linkClickedCap: 8,
    servicesRevisit: 4,
    replied: 12,
    booked: 20,
  },
  halfLifeDays: 14,
  fitCap: 70,
  engagementCap: 30,
  negatives: {
    bouncedOrUnreachable: -20,
    exploringNoTimeline: -5,
  },
  hysteresis: {
    hotEnter: 65,
    hotExit: 55,
    warmEnter: 40,
  },
};

export interface EngagementEventInput {
  type: 'email_opened' | 'link_clicked' | 'services_revisit' | 'reply' | 'calcom_booked';
  occurredAt: Date;
}

export interface SignalInput {
  type: 'new_launch' | 'new_store' | 'active_ads' | 'hiring';
  detectedAt: Date;
  expiresAt: Date;
}

export interface LeadScoreInput {
  services: ServiceId[];
  brandStage?: BrandStage | null;
  expectedVolume?: string | null;
  timeline?: string | null;
  budgetSignal?: string | null;
  websiteOrInstagramReachable?: boolean;
  region?: string | null;
  wantsCustomFormula?: boolean;
  signals?: SignalInput[];
  engagementEvents?: EngagementEventInput[];
  bouncedOrUnreachable?: boolean;
  unsubscribedOrHardBounce?: boolean;
  previousTier?: Tier | null;
  llmAdvisoryFit?: 'high' | 'medium' | 'low' | null;
}

export interface ScoreBreakdown {
  fitScore: number;
  signalScore: number;
  engagementScore: number;
  negativeScore: number;
  totalScore: number;
  tier: Tier;
  disqualifiedReason: string | null;
}

/**
 * Computes exponential decay with a 14-day half-life:
 * points * 0.5 ^ ((now - eventTime) / 14 days)
 */
export function decayPoints(points: number, occurredAt: Date, now: Date, halfLifeDays = 14): number {
  const elapsedMs = Math.max(0, now.getTime() - occurredAt.getTime());
  const elapsedDays = elapsedMs / (1000 * 60 * 60 * 24);
  return points * Math.pow(0.5, elapsedDays / halfLifeDays);
}

/**
 * Pure deterministic scoring engine with fit cap (70), engagement cap (30),
 * 90-day signal expiry, 14-day engagement half-life, overrides, and tier hysteresis.
 */
export function calculateLeadScore(
  input: LeadScoreInput,
  now: Date = new Date(),
  weights: ScoringWeights = DEFAULT_WEIGHTS
): ScoreBreakdown {
  // 1. Fit points from services (highest service + bundle bonus up to +6)
  const sortedServicePts = input.services
    .map((s) => weights.servicePoints[s] ?? 0)
    .sort((a, b) => b - a);

  let rawFit = 0;
  if (sortedServicePts.length > 0) {
    rawFit += sortedServicePts[0];
    const extraCount = sortedServicePts.length - 1;
    rawFit += Math.min(weights.bundleBonusCap, extraCount * weights.bundleBonusPerExtra);
  }

  if (input.brandStage) {
    rawFit += weights.brandStagePoints[input.brandStage] ?? 0;
  }

  if (
    input.expectedVolume &&
    (BUSINESS_CONFIG.serviceableVolumes as readonly string[]).includes(input.expectedVolume)
  ) {
    rawFit += weights.volumeInRangePoints;
  }

  if (input.timeline === 'within_3_months') {
    rawFit += weights.timelineWithin3Months;
  } else if (input.timeline === '3_to_6_months') {
    rawFit += weights.timeline3To6Months;
  }

  if (input.budgetSignal && input.budgetSignal.trim().length > 0 && input.budgetSignal !== 'none') {
    rawFit += weights.budgetSignalPoints;
  }

  if (input.websiteOrInstagramReachable) {
    rawFit += weights.verifiedReachablePoints;
  }

  if (
    input.region &&
    (BUSINESS_CONFIG.serviceableRegions as readonly string[]).includes(input.region.trim().toLowerCase())
  ) {
    rawFit += weights.serviceableRegionPoints;
  }

  // 2. Intent signals (unexpired within 90 days, counted inside fit cap of 70)
  let signalScore = 0;
  for (const sig of input.signals ?? []) {
    if (sig.expiresAt.getTime() > now.getTime()) {
      signalScore += weights.signalPoints[sig.type] ?? 0;
    }
  }

  // LLM advisory adjustment (capped/advisory only, cannot alone push to Hot)
  if (input.llmAdvisoryFit === 'high') rawFit += 3;
  else if (input.llmAdvisoryFit === 'low') rawFit = Math.max(0, rawFit - 5);

  const fitScore = Math.min(weights.fitCap, Number((rawFit + signalScore).toFixed(2)));

  // 3. Engagement points with 14-day half-life and per-action caps
  let openTotal = 0;
  let clickTotal = 0;
  let otherEngagement = 0;

  for (const ev of input.engagementEvents ?? []) {
    if (ev.type === 'email_opened') {
      const pts = decayPoints(weights.engagementPoints.emailOpened, ev.occurredAt, now, weights.halfLifeDays);
      openTotal = Math.min(weights.engagementPoints.emailOpenedCap, openTotal + pts);
    } else if (ev.type === 'link_clicked') {
      const pts = decayPoints(weights.engagementPoints.linkClicked, ev.occurredAt, now, weights.halfLifeDays);
      clickTotal = Math.min(weights.engagementPoints.linkClickedCap, clickTotal + pts);
    } else if (ev.type === 'services_revisit') {
      otherEngagement += decayPoints(
        weights.engagementPoints.servicesRevisit,
        ev.occurredAt,
        now,
        weights.halfLifeDays
      );
    } else if (ev.type === 'reply') {
      otherEngagement += decayPoints(weights.engagementPoints.replied, ev.occurredAt, now, weights.halfLifeDays);
    } else if (ev.type === 'calcom_booked') {
      otherEngagement += decayPoints(weights.engagementPoints.booked, ev.occurredAt, now, weights.halfLifeDays);
    }
  }

  const engagementScore = Math.min(
    weights.engagementCap,
    Number((openTotal + clickTotal + otherEngagement).toFixed(2))
  );

  // 4. Negatives
  let negativeScore = 0;
  if (input.bouncedOrUnreachable) {
    negativeScore += weights.negatives.bouncedOrUnreachable;
  }
  if (input.timeline === 'just_exploring') {
    negativeScore += weights.negatives.exploringNoTimeline;
  }

  const totalScore = Number(
    Math.max(0, Math.min(100, fitScore + engagementScore + negativeScore)).toFixed(2)
  );

  // 5. Tier resolution with overrides & hysteresis
  let tier: Tier;
  if (input.unsubscribedOrHardBounce) {
    tier = 'cold';
  } else if (input.previousTier === 'hot') {
    // Leaves Hot only below 55
    if (totalScore >= weights.hysteresis.hotExit) {
      tier = 'hot';
    } else if (totalScore >= weights.hysteresis.warmEnter) {
      tier = 'warm';
    } else {
      tier = 'cold';
    }
  } else {
    if (totalScore >= weights.hysteresis.hotEnter) {
      tier = 'hot';
    } else if (totalScore >= weights.hysteresis.warmEnter) {
      tier = 'warm';
    } else {
      tier = 'cold';
    }
  }

  // Injection guard: LLM cannot force Hot if rule-based fit + signals is very weak (< 30)
  if (tier === 'hot' && fitScore < 30 && input.llmAdvisoryFit === 'high') {
    tier = 'warm';
  }

  const disqualifiedReason = input.wantsCustomFormula
    ? 'Requested fully custom formula (outside standard no-MOQ catalog)'
    : null;

  return {
    fitScore,
    signalScore,
    engagementScore,
    negativeScore,
    totalScore,
    tier,
    disqualifiedReason,
  };
}
