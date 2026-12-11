import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/db/client';
import { requireAdminAuth } from '@/lib/admin-auth';
import { calculateLeadScore, DEFAULT_WEIGHTS, ScoringWeights } from '@/lib/scoring';
import { ServiceId } from '@/config/business';

export async function POST(req: NextRequest) {
  const denied = requireAdminAuth(req);
  if (denied) return denied;

  try {
    const body = (await req.json()) as {
      weights?: Partial<ScoringWeights>;
      includeTest?: boolean;
    };
    const weights: ScoringWeights = {
      ...DEFAULT_WEIGHTS,
      ...body.weights,
      servicePoints: {
        ...DEFAULT_WEIGHTS.servicePoints,
        ...(body.weights?.servicePoints || {}),
      },
      brandStagePoints: {
        ...DEFAULT_WEIGHTS.brandStagePoints,
        ...(body.weights?.brandStagePoints || {}),
      },
      hysteresis: {
        ...DEFAULT_WEIGHTS.hysteresis,
        ...(body.weights?.hysteresis || {}),
      },
    };

    const includeTest = body.includeTest ?? false;

    const leadsRes = await query<{
      id: string;
      name: string;
      brand_name: string | null;
      brand_stage: 'idea' | 'pre-launch' | 'live' | null;
      expected_volume: string | null;
      timeline: string | null;
      budget_signal: string | null;
      website_domain: string | null;
      instagram: string | null;
      region: string | null;
      status: string;
      tier: string;
      total_score: string;
      services: ServiceId[] | null;
    }>(
      `SELECT l.id, l.name, l.brand_name, l.brand_stage, l.expected_volume, l.timeline,
              l.budget_signal, l.website_domain, l.instagram, l.region, l.status, l.tier,
              l.total_score,
              COALESCE(s.services, '{}') AS services
       FROM leads l
       LEFT JOIN LATERAL (
         SELECT services FROM submissions sub WHERE sub.lead_id = l.id ORDER BY sub.created_at DESC LIMIT 1
       ) s ON true
       WHERE l.deleted_at IS NULL AND ($1::boolean = true OR l.is_test = false)
       ORDER BY l.created_at DESC
       LIMIT 50`,
      [includeTest]
    );

    const now = new Date();
    const ranked = leadsRes.rows
      .map((l) => {
        const sim = calculateLeadScore(
          {
            services: (l.services || []) as ServiceId[],
            brandStage: l.brand_stage,
            expectedVolume: l.expected_volume,
            timeline: l.timeline,
            budgetSignal: l.budget_signal,
            websiteOrInstagramReachable: Boolean(l.website_domain || l.instagram),
            region: l.region,
            wantsCustomFormula: l.status === 'disqualified',
          },
          now,
          weights
        );
        return {
          id: l.id,
          name: l.name,
          brandName: l.brand_name,
          status: l.status,
          storedScore: Number(l.total_score),
          storedTier: l.tier,
          simulatedScore: sim.totalScore,
          simulatedFit: sim.fitScore,
          simulatedTier: sim.tier,
          delta: Number((sim.totalScore - Number(l.total_score)).toFixed(2)),
        };
      })
      .sort((a, b) => b.simulatedScore - a.simulatedScore);

    return NextResponse.json({ ranked });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Simulation failed' },
      { status: 500 }
    );
  }
}
