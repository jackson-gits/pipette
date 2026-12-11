import { BUSINESS_CONFIG, ServiceId } from '@/config/business';
import { QualificationOutput, QualificationPromptInput } from './schema';

const CUSTOM_FORMULA_PATTERNS = [
  /\bcustom\s+formula(tion)?\b/i,
  /\bbespoke\s+formula\b/i,
  /\br&d\b/i,
  /\bfrom\s+scratch\b/i,
  /\bnew\s+active\s+blend\b/i,
  /\breverse\s+engineer\b/i,
  /\bproprietary\s+formula\b/i,
];

export function detectCustomFormulaRequest(message?: string | null): boolean {
  if (!message) return false;
  return CUSTOM_FORMULA_PATTERNS.some((re) => re.test(message));
}

/**
 * Deterministic rules-only fallback classifier.
 * Used if LLM times out or returns invalid JSON twice. Confidence is always 0.
 */
export function runRulesOnlyFallback(
  input: QualificationPromptInput,
  websiteReachable = false
): QualificationOutput {
  const wantsCustom = detectCustomFormulaRequest(input.message);
  const redFlags: string[] = [];

  if (wantsCustom) {
    redFlags.push('Requests custom R&D formula outside standard catalog');
  }
  if (!websiteReachable && !input.instagramBio) {
    redFlags.push('No verified website or Instagram presence');
  }
  if (input.timeline === 'just_exploring') {
    redFlags.push('Exploring with no concrete timeline');
  }

  const stage: QualificationOutput['brand_stage'] =
    input.brandStage === 'live' || input.brandStage === 'pre-launch' || input.brandStage === 'idea'
      ? input.brandStage
      : 'idea';

  const validServices = input.services.filter((s): s is ServiceId =>
    [
      'formulation_existing',
      'packaging_custom',
      'filling_client_solution',
      'label_carton_design',
      'label_stamping',
    ].includes(s)
  );

  let icpFit: QualificationOutput['icp_fit'] = 'medium';
  const volumeOk =
    Boolean(input.expectedVolume) &&
    (BUSINESS_CONFIG.serviceableVolumes as readonly string[]).includes(input.expectedVolume!);

  if (wantsCustom) {
    icpFit = 'low';
  } else if (stage === 'live' && validServices.length > 0 && (volumeOk || websiteReachable)) {
    icpFit = 'high';
  } else if (stage === 'idea' && !volumeOk && input.timeline === 'just_exploring') {
    icpFit = 'low';
  }

  return {
    icp_fit: icpFit,
    brand_stage: stage,
    likely_services: validServices.length > 0 ? validServices : ['unclear'],
    wants_custom_formula: wantsCustom,
    red_flags: redFlags,
    summary: `Rules fallback: ${stage} brand interested in ${validServices.length || 0} service(s).`,
    confidence: 0,
  };
}
