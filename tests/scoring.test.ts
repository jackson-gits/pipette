import { describe, expect, it } from 'vitest';
import { calculateLeadScore, decayPoints } from '@/lib/scoring';

describe('Lead scoring engine', () => {
  const now = new Date('2026-11-28T12:00:00Z');

  it('allows a strong, complete inbound submission to reach Hot immediately (>= 65)', () => {
    const res = calculateLeadScore(
      {
        services: ['formulation_existing', 'packaging_custom', 'label_carton_design'],
        brandStage: 'live',
        expectedVolume: '500_2000',
        timeline: 'within_3_months',
        budgetSignal: 'ready_50k_plus',
        websiteOrInstagramReachable: true,
        region: 'india',
      },
      now
    );

    // 20 + 6 (bundle) + 15 (live) + 10 (vol) + 10 (timeline) + 5 (budget) + 5 (web) + 5 (region) = 76 -> capped at 70
    expect(res.fitScore).toBe(70);
    expect(res.totalScore).toBe(70);
    expect(res.tier).toBe('hot');
  });

  it('caps fit (including signals) at 70 and engagement at 30', () => {
    const future = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
    const res = calculateLeadScore(
      {
        services: ['formulation_existing', 'packaging_custom', 'label_carton_design'],
        brandStage: 'live',
        expectedVolume: '2000_plus',
        timeline: 'within_3_months',
        budgetSignal: 'confirmed',
        websiteOrInstagramReachable: true,
        region: 'india',
        signals: [
          { type: 'new_launch', detectedAt: now, expiresAt: future },
          { type: 'active_ads', detectedAt: now, expiresAt: future },
        ],
        engagementEvents: [
          { type: 'calcom_booked', occurredAt: now },
          { type: 'reply', occurredAt: now },
          { type: 'link_clicked', occurredAt: now },
        ],
      },
      now
    );

    expect(res.fitScore).toBe(70);
    expect(res.engagementScore).toBe(30);
    expect(res.totalScore).toBe(100);
  });

  it('decays engagement with exact 14-day half-life and ignores expired 90d signals', () => {
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 3600 * 1000);
    const expiredSignalDate = new Date(now.getTime() - 1 * 24 * 3600 * 1000);

    expect(decayPoints(20, fourteenDaysAgo, now, 14)).toBeCloseTo(10, 4);

    const res = calculateLeadScore(
      {
        services: ['label_stamping'],
        brandStage: 'idea',
        signals: [{ type: 'new_launch', detectedAt: fourteenDaysAgo, expiresAt: expiredSignalDate }],
        engagementEvents: [{ type: 'calcom_booked', occurredAt: fourteenDaysAgo }],
      },
      now
    );

    expect(res.signalScore).toBe(0);
    expect(res.engagementScore).toBeCloseTo(10, 2);
  });

  it('enforces Hot tier hysteresis (enters >= 65, stays Hot until < 55)', () => {
    const score60 = {
      services: ['formulation_existing'] as ['formulation_existing'],
      brandStage: 'live' as const,
      expectedVolume: '500_2000',
      timeline: 'within_3_months',
      budgetSignal: 'yes',
      // 20 + 15 + 10 + 10 + 5 = 60
    };

    const asNewLead = calculateLeadScore({ ...score60, previousTier: 'warm' }, now);
    expect(asNewLead.totalScore).toBe(60);
    expect(asNewLead.tier).toBe('warm');

    const alreadyHotLead = calculateLeadScore({ ...score60, previousTier: 'hot' }, now);
    expect(alreadyHotLead.totalScore).toBe(60);
    expect(alreadyHotLead.tier).toBe('hot');
  });

  it('overrides tier to Cold on unsubscribe or hard bounce regardless of score', () => {
    const res = calculateLeadScore(
      {
        services: ['formulation_existing', 'packaging_custom', 'label_carton_design'],
        brandStage: 'live',
        expectedVolume: '500_2000',
        timeline: 'within_3_months',
        unsubscribedOrHardBounce: true,
      },
      now
    );
    expect(res.tier).toBe('cold');
  });

  it('prevents LLM advisory fit from pushing a weak lead to Hot alone', () => {
    const res = calculateLeadScore(
      {
        services: ['label_stamping'],
        brandStage: 'idea',
        llmAdvisoryFit: 'high',
        engagementEvents: [{ type: 'calcom_booked', occurredAt: now }],
      },
      now
    );
    // fitScore = 5 + 2 + 3 = 10 (< 30), engagement = 20 -> total 30
    expect(res.tier).not.toBe('hot');
  });
});
