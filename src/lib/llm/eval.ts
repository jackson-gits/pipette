export type FitLabel = 'high' | 'medium' | 'low';

export interface EvalPair {
  humanLabel: FitLabel;
  modelLabel: FitLabel;
}

export interface PerLabelStats {
  label: FitLabel;
  support: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface EvalReport {
  n: number;
  agreement: number;
  cohensKappa: number;
  confusionMatrix: Record<FitLabel, Record<FitLabel, number>>;
  perLabel: PerLabelStats[];
  caveat: string;
}

const LABELS: FitLabel[] = ['high', 'medium', 'low'];

/**
 * Computes exact agreement, Cohen's kappa, 3x3 confusion matrix, and per-label metrics
 * for blind human labels vs LLM predictions on the held-out set.
 */
export function evaluateQualification(pairs: EvalPair[]): EvalReport {
  const n = pairs.length;
  const matrix: Record<FitLabel, Record<FitLabel, number>> = {
    high: { high: 0, medium: 0, low: 0 },
    medium: { high: 0, medium: 0, low: 0 },
    low: { high: 0, medium: 0, low: 0 },
  };

  let matches = 0;
  for (const p of pairs) {
    matrix[p.humanLabel][p.modelLabel] += 1;
    if (p.humanLabel === p.modelLabel) matches += 1;
  }

  const agreement = n === 0 ? 0 : Number((matches / n).toFixed(4));

  // Expected agreement by chance (p_e)
  let pe = 0;
  if (n > 0) {
    for (const label of LABELS) {
      const humanCount = pairs.filter((p) => p.humanLabel === label).length;
      const modelCount = pairs.filter((p) => p.modelLabel === label).length;
      pe += (humanCount / n) * (modelCount / n);
    }
  }

  const cohensKappa =
    n === 0 || pe === 1 ? 0 : Number(((agreement - pe) / (1 - pe)).toFixed(4));

  const perLabel: PerLabelStats[] = LABELS.map((label) => {
    const tp = matrix[label][label];
    const support = LABELS.reduce((sum, pred) => sum + matrix[label][pred], 0);
    const predictedCount = LABELS.reduce((sum, actual) => sum + matrix[actual][label], 0);
    const precision = predictedCount === 0 ? 0 : Number((tp / predictedCount).toFixed(4));
    const recall = support === 0 ? 0 : Number((tp / support).toFixed(4));
    const f1 =
      precision + recall === 0
        ? 0
        : Number(((2 * precision * recall) / (precision + recall)).toFixed(4));
    return { label, support, precision, recall, f1 };
  });

  return {
    n,
    agreement,
    cohensKappa,
    confusionMatrix: matrix,
    perLabel,
    caveat:
      n < 50
        ? `Sample size n=${n} gives a wide confidence interval; treat metrics as directional only.`
        : `Evaluated on n=${n} held-out leads; monitor drift on new real submissions.`,
  };
}
