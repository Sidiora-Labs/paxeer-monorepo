import type {
  HolderDistribution,
  PaxHistoryResponse,
  RankingCategory,
  RankingsResponse,
} from '@/lib/api';

export const POOL_RANKING_CATEGORIES = {
  trending: 'trending',
  breakout: 'breakout',
  new: 'new',
  top_volume: 'volume',
  unusual: 'unusual',
  movers: 'movers',
} as const satisfies Record<RankingCategory, string>;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function poolRankings(
  value: unknown,
  category: RankingCategory,
  limit: number,
  offset: number
): RankingsResponse & { quality: unknown } {
  if (!object(value) || !object(value.data) || !object(value.data.snapshot)) {
    throw new Error('Invalid pool ranking snapshot');
  }
  const snapshot = value.data.snapshot;
  if (
    snapshot.category !== POOL_RANKING_CATEGORIES[category] ||
    !Array.isArray(snapshot.items) ||
    value.quality === 'quarantined'
  ) {
    throw new Error('Invalid pool ranking snapshot');
  }
  const total =
    typeof snapshot.totalEligible === 'string' && /^\d+$/.test(snapshot.totalEligible)
      ? Number(snapshot.totalEligible)
      : snapshot.totalEligible;
  if (!nonnegativeInteger(total)) throw new Error('Invalid pool ranking total');
  const items = snapshot.items.map((entry: unknown) => {
    if (
      !object(entry) ||
      typeof entry.poolAddress !== 'string' ||
      !/^0x[0-9a-fA-F]{40}$/.test(entry.poolAddress) ||
      !nonnegativeInteger(entry.rank) ||
      entry.rank < 1 ||
      typeof entry.score !== 'string' ||
      !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(entry.score) ||
      !Number.isFinite(Number(entry.score))
    ) {
      throw new Error('Invalid pool ranking entry');
    }
    return { poolAddress: entry.poolAddress, rank: entry.rank, score: Number(entry.score) };
  });
  return {
    category,
    items: items.slice(offset, offset + limit),
    total,
    limit,
    offset,
    quality: value.quality,
  };
}

export function poolHolders(value: unknown): unknown {
  if (!object(value) || !Object.prototype.hasOwnProperty.call(value, 'distribution')) return value;
  if (
    !object(value.distribution) ||
    !object(value.distribution.top10) ||
    !nonnegativeInteger(value.totalHolders) ||
    !Array.isArray(value.walletMap)
  ) {
    throw new Error('Invalid pool holder distribution');
  }
  const basisPoints = value.distribution.top10.basisPoints;
  if (basisPoints !== null && (typeof basisPoints !== 'string' || !/^\d+$/.test(basisPoints))) {
    throw new Error('Invalid pool holder concentration');
  }
  const holders = value.walletMap
    .map((entry: unknown) => {
      if (
        !object(entry) ||
        typeof entry.address !== 'string' ||
        typeof entry.balance !== 'string' ||
        !nonnegativeInteger(entry.pctBps) ||
        !nonnegativeInteger(entry.rank) ||
        entry.rank < 1
      ) {
        throw new Error('Invalid pool holder entry');
      }
      return {
        address: entry.address,
        balance: entry.balance,
        pctBps: entry.pctBps,
        rank: entry.rank,
      };
    })
    .sort((a, b) => a.rank - b.rank);
  const totalHolders = value.totalHolders;
  function concentration(count: number): string {
    return holders.length >= Math.min(count, totalHolders)
      ? holders
          .slice(0, count)
          .reduce((sum, entry) => sum + BigInt(entry.pctBps), 0n)
          .toString()
      : '';
  }
  return {
    totalHolders,
    top10: holders.slice(0, 10),
    top10Pct: basisPoints ?? '',
    top20Pct: concentration(20),
    top50Pct: concentration(50),
    brackets: [],
    bracketsReason: 'source_bands_differ',
    coverage: value.coverage,
  } satisfies HolderDistribution & { bracketsReason: string; coverage: unknown };
}

export function poolHistoryUnavailable(
  value: unknown,
  status: number
): (PaxHistoryResponse & { reason: 'source_unavailable' | 'pool_unknown' }) | null {
  if (!object(value)) return null;
  const reason =
    status === 503 && value.code === 'DEPENDENCY_UNAVAILABLE'
      ? 'source_unavailable'
      : status === 404 && value.code === 'NOT_FOUND'
        ? 'pool_unknown'
        : null;
  return reason ? { s: 'no_data', t: [], o: [], h: [], l: [], c: [], v: [], reason } : null;
}

export function chartHistory(value: unknown): PaxHistoryResponse {
  if (!object(value)) throw new Error('Invalid pool history');
  const history = value;
  if (history.s === 'no_data') {
    return { s: 'no_data', t: [], o: [], h: [], l: [], c: [], v: [] };
  }
  function numbers(input: unknown): input is number[] {
    return Array.isArray(input) && input.every((n) => typeof n === 'number' && Number.isFinite(n));
  }
  if (
    history.s !== 'ok' ||
    !numbers(history.t) ||
    !numbers(history.o) ||
    !numbers(history.h) ||
    !numbers(history.l) ||
    !numbers(history.c) ||
    !numbers(history.v)
  ) {
    throw new Error('Invalid pool history');
  }
  const length = history.t.length;
  if (
    ![history.o, history.h, history.l, history.c, history.v].every(
      (values) => values.length === length
    )
  ) {
    throw new Error('Invalid pool history');
  }
  return {
    s: history.s,
    t: history.t,
    o: history.o,
    h: history.h,
    l: history.l,
    c: history.c,
    v: history.v,
  };
}
