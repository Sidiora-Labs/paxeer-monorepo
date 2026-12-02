const POOL_BASE_VARIABLES = {
  ranking: 'POOL_RANKING_UPSTREAM_BASE',
  stats: 'POOL_STATS_UPSTREAM_BASE',
  candles: 'POOL_CHARTS_UPSTREAM_BASE',
  metadata: 'POOL_METADATA_UPSTREAM_BASE',
} as const;

export function poolSource(kind: string): { base: string; dedicated: boolean } | null {
  const variable = Object.prototype.hasOwnProperty.call(POOL_BASE_VARIABLES, kind)
    ? POOL_BASE_VARIABLES[kind as keyof typeof POOL_BASE_VARIABLES]
    : undefined;
  const dedicatedBase = variable ? process.env[variable] : undefined;
  if (dedicatedBase) {
    return { base: dedicatedBase.replace(/\/+$/, ''), dedicated: true };
  }
  const sharedBase = process.env.SIDIORA_SDK_UPSTREAM;
  return sharedBase
    ? { base: `${sharedBase.replace(/\/+$/, '')}/${kind}`, dedicated: false }
    : null;
}
