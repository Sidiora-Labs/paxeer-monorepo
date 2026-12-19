import { encodeFunctionData, getAddress, isAddress, maxUint256, zeroAddress, type Address } from 'viem';
import { routerAbi } from './abis.js';

const discovery = 'https://launchpad.paxeer.app/agents/interface.json';
const intervals = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'] as const;
export type Interval = typeof intervals[number];
export type Side = 'buy' | 'sell';

export class MarketHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`incipio GET returned HTTP ${status}`);
    this.name = 'MarketHttpError';
    this.status = status;
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected object');
  return value as Record<string, unknown>;
}

function address(value: unknown): Address {
  if (typeof value !== 'string' || !isAddress(value) || value === zeroAddress) {
    throw new TypeError('Expected nonzero address');
  }
  return getAddress(value);
}

function raw(value: unknown) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw new TypeError('Invalid raw amount');
  return value;
}

function side(value: unknown): Side {
  if (value !== 'buy' && value !== 'sell') throw new TypeError('Expected buy or sell');
  return value;
}

function price(value: unknown) {
  const p = record(value);
  const denominator = raw(p.denominator);
  if (denominator === '0') throw new TypeError('Zero price denominator');
  return { numerator: raw(p.numerator), denominator };
}

async function read(url: string) {
  const response = await fetch(url, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new MarketHttpError(response.status);
  }
  return record(await response.json());
}

async function snapshot(url: string) {
  const { data, quality } = await read(url);
  if (quality !== 'complete' && quality !== 'partial' && quality !== 'stale' && quality !== 'quarantined') {
    throw new TypeError('Invalid market quality');
  }
  return { data: record(data), quality } as const;
}

async function page<T>(url: string, limit: number, parse: (row: Record<string, unknown>) => T) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Expected limit 1..100');
  const { data, quality } = await snapshot(`${url}${url.includes('?') ? '&' : '?'}limit=${limit}`);
  if (!Array.isArray(data.items)) throw new TypeError('Missing items');
  return { quality, items: data.items.map(item => parse(record(item))) };
}

function pool(row: Record<string, unknown>) {
  if (row.chainId !== '125') throw new TypeError('Expected pool on chain 125');
  return { poolAddress: address(row.poolAddress), tokenAddress: address(row.tokenAddress) };
}

/** Discover the public data origin once. Reuse the returned client across reads. */
export async function connectIncipio() {
  const info = await read(discovery);
  if (info.documentVersion !== 1 || record(info.chain).id !== 125) throw new Error('Unexpected incipio network');
  const origin = record(info.endpoints).data;
  if (typeof origin !== 'string' || !origin.startsWith('https://') || new URL(origin).origin !== origin) {
    throw new TypeError('Expected HTTPS data origin');
  }
  const base = origin + '/v2/pools';
  const path = (id: Address) => base + '/' + id.toLowerCase();
  return {
    chainId: 125 as const,
    coins(limit = 5) {
      return page(base + '?sort=new', limit, pool);
    },
    async coin(poolAddress: Address) {
      const id = address(poolAddress);
      const { data, quality } = await snapshot(path(id));
      const coin = pool(record(data.pool));
      const stats = record(data.stats);
      if (coin.poolAddress !== id || address(stats.poolAddress) !== id) throw new TypeError('Pool mismatch');
      const spot = stats.spotPriceUsdlRaw;
      return { ...coin, quality, spotPriceUsdlRaw: spot == null ? null : raw(spot) };
    },
    async trades(poolAddress: Address, limit = 5) {
      const id = address(poolAddress);
      return page(path(id) + '/trades', limit, row => {
        if (address(row.poolAddress) !== id) throw new TypeError('Pool mismatch');
        return { side: side(row.side), tokenAmountRaw: raw(row.tokenAmountRaw), usdlAmountRaw: raw(row.usdlAmountRaw) };
      });
    },
    async candles(poolAddress: Address, interval: Interval, from: Date, to: Date, limit = 5) {
      const id = address(poolAddress);
      if (!intervals.includes(interval) || !(from < to)) throw new RangeError('Invalid candle range');
      const query = new URLSearchParams({ interval, from: from.toISOString(), to: to.toISOString() });
      return page(path(id) + '/candles?' + query, limit, row => {
        if (address(row.poolAddress) !== id || row.interval !== interval || typeof row.start !== 'string') {
          throw new TypeError('Unexpected candle');
        }
        return {
          start: row.start, open: price(row.open), high: price(row.high), low: price(row.low),
          close: price(row.close), volumeUsdlRaw: raw(row.volumeUsdlRaw),
        };
      });
    },
  };
}

export interface TradeInput {
  chainId: 125;
  router: Address;
  pool: Address;
  side: Side;
  amountIn: bigint;
  minOut: bigint;
  /** Unix seconds */
  deadline: bigint;
}

/** Encode a nonpayable router call. The caller supplies a trusted router and slippage floor. */
export function buildTrade(input: TradeInput) {
  const { chainId, router, pool, side: action, amountIn, minOut, deadline } = input;
  if (chainId !== 125) throw new Error('Expected chain 125');
  for (const amount of [amountIn, minOut, deadline]) {
    if (typeof amount !== 'bigint' || amount <= 0n || amount > maxUint256) {
      throw new RangeError('Expected positive uint256 bigint');
    }
  }
  if (deadline <= BigInt(Math.floor(Date.now() / 1000))) throw new RangeError('Expired deadline');
  const data = encodeFunctionData({
    abi: routerAbi, functionName: side(action), args: [address(pool), amountIn, minOut, deadline],
  });
  return { chainId, to: address(router), data, value: 0n } as const;
}
