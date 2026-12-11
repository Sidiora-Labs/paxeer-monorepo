/**
 * Readable labels for the risk factor codes GET /stats/{p}/risk returns. The codes and their thresholds are the
 * stats-workers risk model (internal/risk/risk.go, versioned.go, model-v1.json); `creator_sold` is the code the
 * risk route reads for `details.hasCreatorSold` (internal/httpapi/pool_analytics.go).
 */
export const riskFactorLabels: Readonly<Record<string, string>> = {
  very_new: 'Under an hour old',
  new: 'Under a day old',
  extreme_concentration: 'Top 10 hold over 80%',
  high_concentration: 'Top 10 hold over 50%',
  creator_heavy: 'Creator holds over 50%',
  creator_significant: 'Creator holds over 20%',
  low_activity: 'Low activity',
  few_holders: 'Few holders',
  creator_sold: 'Creator sold',
};

/** The label for a factor code; a code without one reads as a sentence ("whale_rotation" -> "Whale rotation"). */
export function riskFactorLabel(code: string): string {
  const known = Object.prototype.hasOwnProperty.call(riskFactorLabels, code) ? riskFactorLabels[code] : undefined;
  if (known) return known;
  const words = code.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.\s]+/g, ' ').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Unnamed factor';
}
