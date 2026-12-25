import { getEnvValue } from 'configs/app/utils';

import {
  getIncipioPoolLabels, getIncipioPoolsServerState, removeIncipioPoolLabels, setIncipioPoolLabels,
  type IncipioContractOrigin, type IncipioPoolLabel,
} from './incipioPools';

const REFRESH_MS = 120_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_PAGES = 20;
const PAGE_SIZE = 50;
const INITIAL_WAIT_MS = 2_000;
const RETRY_DELAYS_MS = [ 5_000, 10_000, 20_000, 40_000 ];
const RETRY_INTERVAL_MS = 60_000;
type LaunchpadPoolItem = { chainId?: unknown; poolAddress?: unknown; tokenAddress?: unknown; creator?: unknown; createdPosition?: unknown };

const ALWAYS_HIDDEN = new Set([ '0x8458b644e7512edab9fb59eb3d651aaaef048824' ]);

const getState = getIncipioPoolsServerState;

const launchpadOrigin = () => {
  // eslint-disable-next-line no-restricted-properties
  return process.env.INCIPIO_LAUNCHPAD_API_URL;
};

const timeoutFetch = async(url: string) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
};

export const apiOrigin = () => {
  const host = getEnvValue('NEXT_PUBLIC_API_HOST');
  if (!host) return;
  const protocol = getEnvValue('NEXT_PUBLIC_API_PROTOCOL') || 'https';
  const port = getEnvValue('NEXT_PUBLIC_API_PORT');
  return `${ protocol }://${ host }${ port ? `:${ port }` : '' }${ (getEnvValue('NEXT_PUBLIC_API_BASE_PATH') || '').replace(/\/$/, '') }`;
};

const tokenSymbol = async(tokenAddress: string) => {
  const origin = apiOrigin();
  if (!origin) return { symbol: '', failed: true };
  try {
    const response = await timeoutFetch(`${ origin }/api/v2/tokens/${ tokenAddress }`);
    if (response.status === 404) return { symbol: '', failed: false };
    if (!response.ok) return { symbol: '', failed: true };
    const data = await response.json() as { symbol?: unknown };
    return { symbol: typeof data.symbol === 'string' ? data.symbol : '', failed: false };
  } catch {
    return { symbol: '', failed: true };
  }
};

async function readLaunchpad() {
  // eslint-disable-next-line no-restricted-properties
  const origin = process.env.INCIPIO_LAUNCHPAD_API_URL;
  if (!origin) return;
  const result: Array<LaunchpadPoolItem> = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL('/v2/pools', origin);
    url.searchParams.set('sort', 'new');
    url.searchParams.set('limit', String(PAGE_SIZE));
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await timeoutFetch(url.toString());
    if (!response.ok) throw new Error(`launchpad ${ response.status }`);
    const body = await response.json() as {
      data?: { items?: Array<LaunchpadPoolItem> };
      nextCursor?: unknown;
    };
    const items = body.data?.items;
    if (!Array.isArray(items)) throw new Error('invalid launchpad response');
    result.push(...items);
    if (typeof body.nextCursor !== 'string' || !body.nextCursor) break;
    cursor = body.nextCursor;
  }
  if (result.length === 0) throw new Error('empty launchpad response');
  return result;
}

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const HASH_RE = /^0x[0-9a-f]{64}$/;

const getLaunchpadOrigin = (item: LaunchpadPoolItem) => {
  if (String(item.chainId) !== '125' || typeof item.creator !== 'string' || !ADDRESS_RE.test(item.creator.toLowerCase())) return;
  if (!item.createdPosition || typeof item.createdPosition !== 'object') return;
  const position = item.createdPosition as { transactionHash?: unknown; chainId?: unknown };
  if (position.chainId !== undefined && String(position.chainId) !== '125') return;
  const hash = position.transactionHash;
  if (typeof hash !== 'string' || !HASH_RE.test(hash.toLowerCase())) return;
  return { creator: item.creator.toLowerCase(), transactionHash: hash.toLowerCase() } satisfies IncipioContractOrigin;
};

async function readHidden(origin: string) {
  const response = await timeoutFetch(new URL('/v2/public-coin-exclusions', origin).toString());
  if (!response.ok) throw new Error(`hidden list ${ response.status }`);
  const body = await response.json() as unknown;
  if (!Array.isArray(body)) throw new Error('invalid hidden list');
  return new Set(body.filter((value): value is string => typeof value === 'string').map(value => value.toLowerCase()));
}

async function resolveSymbols(pools: Array<{ address: string; tokenAddress: string }>, previous: Map<string, IncipioPoolLabel>) {
  const next: Array<IncipioPoolLabel> = [];
  let failed = false;
  for (let index = 0; index < pools.length; index += 5) {
    const batch = pools.slice(index, index + 5).map(async(pool) => {
      const old = previous.get(pool.address);
      if (old?.symbol) return old;
      const result = await tokenSymbol(pool.tokenAddress);
      failed ||= result.failed;
      return { address: pool.address, tokenAddress: pool.tokenAddress, symbol: result.symbol };
    });
    next.push(...await Promise.all(batch));
  }
  return { labels: next, failed };
}

export async function refreshIncipioPools(force = false) {
  const state = getState();
  const origin = launchpadOrigin();
  if (!origin) {
    state.hasGoodRead = true;
    return;
  }
  if (!force && (Date.now() - state.lastRefresh < REFRESH_MS ||
    (!state.hasGoodRead && Date.now() < state.nextRetryAt) ||
    (state.hasGoodRead && Date.now() - state.lastAttempt < 60_000))) return state.refreshPromise;
  if (state.refreshPromise) return state.refreshPromise;
  state.lastAttempt = Date.now();
  state.refreshPromise = (async() => {
    let succeeded = false;
    try {
      let currentHidden: Set<string>;
      try {
        currentHidden = await readHidden(origin);
        state.hiddenAddresses = currentHidden;
      } catch (error) {
        // Keep the previous hidden set and do not add pools from an uncertain round.
        throw new Error(`hidden list unavailable: ${ error instanceof Error ? error.message : error }`);
      }
      const excluded = new Set([ ...ALWAYS_HIDDEN, ...state.hiddenAddresses ]);
      const items = await readLaunchpad();
      if (!items) return;
      const previous = new Map(getIncipioPoolLabels().map(pool => [ pool.address, pool ]));
      const pools: Array<{ address: string; tokenAddress: string }> = [];
      const origins = new Map<string, IncipioContractOrigin>();
      const hiddenOriginAddresses = new Set<string>();
      for (const item of items) {
        if (typeof item.poolAddress !== 'string' || typeof item.tokenAddress !== 'string') throw new Error('invalid pool item');
        const address = item.poolAddress.toLowerCase();
        const tokenAddress = item.tokenAddress.toLowerCase();
        if (excluded.has(address) || excluded.has(tokenAddress)) {
          hiddenOriginAddresses.add(address);
          hiddenOriginAddresses.add(tokenAddress);
        } else {
          pools.push({ address, tokenAddress });
          const launchpadEntryOrigin = getLaunchpadOrigin(item);
          if (launchpadEntryOrigin) {
            origins.set(address, launchpadEntryOrigin);
            origins.set(tokenAddress, launchpadEntryOrigin);
          }
        }
      }
      const resolved = await resolveSymbols(pools, previous);
      for (const old of previous.values()) if (!resolved.labels.some(pool => pool.address === old.address)) resolved.labels.push(old);
      setIncipioPoolLabels(resolved.labels);
      removeIncipioPoolLabels(excluded);
      for (const pool of pools) {
        state.origins.delete(pool.address);
        state.origins.delete(pool.tokenAddress);
      }
      for (const [ address, origin ] of origins) state.origins.set(address, origin);
      for (const address of excluded) state.origins.delete(address.toLowerCase());
      for (const address of hiddenOriginAddresses) state.origins.delete(address);
      state.lastRefresh = Date.now();
      if (resolved.failed && !state.hasGoodRead) throw new Error('one or more token symbols unavailable');
      state.hasGoodRead = true;
      state.retryIndex = 0;
      state.nextRetryAt = 0;
      succeeded = true;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[incipio labels] refresh failed', error instanceof Error ? error.message : error);
    } finally {
      state.refreshPromise = undefined;
      if (!succeeded && !state.hasGoodRead) scheduleRetry();
    }
  })();
  return state.refreshPromise;
}

export function getIncipioPoolLabelsResponse() {
  return getIncipioPoolLabels().map(({ address, tokenAddress, symbol }) => ({ address, tokenAddress, symbol }));
}

export function isIncipioPoolsComplete() {
  return !launchpadOrigin() || getState().hasGoodRead;
}

export async function waitForInitialIncipioPools() {
  if (isIncipioPoolsComplete()) return;
  const promise = getState().refreshPromise || refreshIncipioPools();
  if (!promise) return;
  await Promise.race([
    promise,
    new Promise<void>(resolve => setTimeout(resolve, INITIAL_WAIT_MS)),
  ]);
}

function scheduleRetry() {
  const state = getState();
  if (state.retryTimer || state.hasGoodRead || !launchpadOrigin()) return;
  const delay = RETRY_DELAYS_MS[state.retryIndex] ?? RETRY_INTERVAL_MS;
  state.retryIndex++;
  state.nextRetryAt = Date.now() + delay;
  state.retryTimer = setTimeout(() => {
    state.retryTimer = undefined;
    void refreshIncipioPools(true);
  }, delay);
  state.retryTimer.unref?.();
}
