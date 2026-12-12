import { statsApiUrl } from '@/core/sdk-config';

export interface RiskBreakdown { riskRating: number; riskLevel: 'low' | 'medium' | 'high'; riskFactors: string[]; details: { holderCount: number | null; top10ConcentrationPct: number | null; creatorHoldingsPct: number | null; hasCreatorSold: boolean | null; isNew: boolean | null; ageSeconds: number | null } }

class RiskRequestError extends Error {
  constructor(readonly status: number) { super(`GET /stats/{p}/risk answered ${status}`); }
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function parseRisk(value: unknown): RiskBreakdown {
  if (!value || typeof value !== 'object') throw new TypeError('Risk breakdown is not an object');
  const row = value as Record<string, unknown>;
  const details = (row.details && typeof row.details === 'object' ? row.details : {}) as Record<string, unknown>;
  const rating = numberOrNull(row.riskRating);
  if (rating === null || !['low', 'medium', 'high'].includes(String(row.riskLevel))) throw new TypeError('Risk breakdown shape disagreement');
  const factors = Array.isArray(row.riskFactors) ? row.riskFactors.filter((item): item is string => typeof item === 'string') : [];
  return {
    riskRating: rating,
    riskLevel: row.riskLevel as RiskBreakdown['riskLevel'],
    riskFactors: factors,
    details: {
      holderCount: numberOrNull(details.holderCount),
      top10ConcentrationPct: numberOrNull(details.top10ConcentrationPct),
      creatorHoldingsPct: numberOrNull(details.creatorHoldingsPct),
      hasCreatorSold: typeof details.hasCreatorSold === 'boolean' ? details.hasCreatorSold : null,
      isNew: typeof details.isNew === 'boolean' ? details.isNew : null,
      ageSeconds: numberOrNull(details.ageSeconds),
    },
  };
}

// GET /stats/{p}/risk is served by core/stats-workers only (pool_analytics.go);
// core/api has no such route, so without a stats host the request is not made.
export async function fetchRisk(pool: string, signal: AbortSignal): Promise<RiskBreakdown> {
  const url = statsApiUrl(`/stats/${pool}/risk`);
  if (!url) throw new Error('No stats host is configured');
  const response = await fetch(url, { signal, headers: { accept: 'application/json' } });
  if (!response.ok) throw new RiskRequestError(response.status);
  return parseRisk(await response.json());
}
