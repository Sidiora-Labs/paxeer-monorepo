import { getEnvValue } from 'configs/app/utils';

import { getIncipioPoolLabels, removeIncipioPoolLabels, setIncipioPoolLabels, type IncipioPoolLabel } from './incipioPools';

const REFRESH_MS = 120_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_PAGES = 20;
const PAGE_SIZE = 50;

let lastRefresh = 0;
let lastAttempt = 0;
let refreshPromise: Promise<void> | undefined;
let hiddenAddresses = new Set<string>();
const ALWAYS_HIDDEN = new Set([ '0x8458b644e7512edab9fb59eb3d651aaaef048824' ]);

const timeoutFetch = async(url: string) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
};

const apiOrigin = () => {
  const host = getEnvValue('NEXT_PUBLIC_API_HOST');
  if (!host) return;
  const protocol = getEnvValue('NEXT_PUBLIC_API_PROTOCOL') || 'https';
  const port = getEnvValue('NEXT_PUBLIC_API_PORT');
  return `${ protocol }://${ host }${ port ? `:${ port }` : '' }${ (getEnvValue('NEXT_PUBLIC_API_BASE_PATH') || '').replace(/\/$/, '') }`;
};

const tokenSymbol = async(tokenAddress: string) => {
  const origin = apiOrigin();
  if (!origin) return '';
  try {
    const response = await timeoutFetch(`${ origin }/api/v2/tokens/${ tokenAddress }`);
    if (!response.ok) return '';
    const data = await response.json() as { symbol?: unknown };
    return typeof data.symbol === 'string' ? data.symbol : '';
  } catch {
    return '';
  }
};

async function readLaunchpad() {
  // eslint-disable-next-line no-restricted-properties
  const origin = process.env.INCIPIO_LAUNCHPAD_API_URL;
  if (!origin) return;
  const result: Array<{ poolAddress?: unknown; tokenAddress?: unknown }> = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL('/v2/pools', origin);
    url.searchParams.set('sort', 'new');
    url.searchParams.set('limit', String(PAGE_SIZE));
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await timeoutFetch(url.toString());
    if (!response.ok) throw new Error(`launchpad ${ response.status }`);
    const body = await response.json() as { data?: { items?: Array<{ poolAddress?: unknown; tokenAddress?: unknown }> }; nextCursor?: unknown };
    const items = body.data?.items;
    if (!Array.isArray(items)) throw new Error('invalid launchpad response');
    result.push(...items);
    if (typeof body.nextCursor !== 'string' || !body.nextCursor) break;
    cursor = body.nextCursor;
  }
  if (result.length === 0) throw new Error('empty launchpad response');
  return result;
}

async function readHidden(origin: string) {
  const response = await timeoutFetch(new URL('/v2/public-coin-exclusions', origin).toString());
  if (!response.ok) throw new Error(`hidden list ${ response.status }`);
  const body = await response.json() as unknown;
  if (!Array.isArray(body)) throw new Error('invalid hidden list');
  return new Set(body.filter((value): value is string => typeof value === 'string').map(value => value.toLowerCase()));
}

async function resolveSymbols(pools: Array<{ address: string; tokenAddress: string }>, previous: Map<string, IncipioPoolLabel>) {
  const next: Array<IncipioPoolLabel> = [];
  for (let index = 0; index < pools.length; index += 5) {
    const batch = pools.slice(index, index + 5).map(async(pool) => ({
      address: pool.address,
      tokenAddress: pool.tokenAddress,
      symbol: previous.get(pool.address)?.symbol || await tokenSymbol(pool.tokenAddress),
    }));
    next.push(...await Promise.all(batch));
  }
  return next;
}

export async function refreshIncipioPools(force = false) {
  if (!force && (Date.now() - lastRefresh < REFRESH_MS || Date.now() - lastAttempt < 60_000)) return;
  if (refreshPromise) return refreshPromise;
  lastAttempt = Date.now();
  refreshPromise = (async() => {
    try {
      // eslint-disable-next-line no-restricted-properties
      const origin = process.env.INCIPIO_LAUNCHPAD_API_URL;
      if (!origin) return;
      let currentHidden: Set<string>;
      try {
        currentHidden = await readHidden(origin);
        hiddenAddresses = currentHidden;
      } catch (error) {
        // Keep the previous hidden set and do not add pools from an uncertain round.
        // eslint-disable-next-line no-console
        console.warn('[incipio labels] hidden list unavailable', error instanceof Error ? error.message : error);
        return;
      }
      const excluded = new Set([ ...ALWAYS_HIDDEN, ...hiddenAddresses ]);
      const items = await readLaunchpad();
      if (!items) return;
      const previous = new Map(getIncipioPoolLabels().map(pool => [ pool.address, pool ]));
      const pools: Array<{ address: string; tokenAddress: string }> = [];
      for (const item of items) {
        if (typeof item.poolAddress !== 'string' || typeof item.tokenAddress !== 'string') throw new Error('invalid pool item');
        const address = item.poolAddress.toLowerCase();
        const tokenAddress = item.tokenAddress.toLowerCase();
        if (!excluded.has(address) && !excluded.has(tokenAddress)) pools.push({ address, tokenAddress });
      }
      const next = await resolveSymbols(pools, previous);
      for (const old of previous.values()) if (!next.some(pool => pool.address === old.address)) next.push(old);
      setIncipioPoolLabels(next);
      removeIncipioPoolLabels(excluded);
      lastRefresh = Date.now();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[incipio labels] refresh failed', error instanceof Error ? error.message : error);
    } finally {
      refreshPromise = undefined;
    }
  })();
  return refreshPromise;
}

export function getIncipioPoolLabelsResponse() {
  return getIncipioPoolLabels().map(({ address, tokenAddress, symbol }) => ({ address, tokenAddress, symbol }));
}
