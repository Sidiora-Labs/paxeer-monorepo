import React from 'react';

import config from 'configs/app';

import { getIncipioPoolsSnapshot, replaceIncipioPoolLabels, subscribeIncipioPools } from './incipioPools';

let loaderStarted = false;
function startIncipioPoolLoader() {
  if (loaderStarted) return;
  loaderStarted = true;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryIndex = 0;
  let readInFlight = false;
  let readDue = true;

  const schedule = (delay: number) => {
    if (retryTimer) clearTimeout(retryTimer);
    readDue = false;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      readDue = true;
      void load();
    }, delay);
  };

  async function load() {
    if (readInFlight || document.visibilityState !== 'visible') return;
    readInFlight = true;
    readDue = false;
    try {
      const response = await fetch(`${ config.app.basePath }/node-api/incipio-pools`);
      if (!response.ok) throw new Error(`incipio pools ${ response.status }`);
      const body = await response.json() as { complete?: unknown; pools?: Array<{ address?: unknown; tokenAddress?: unknown; symbol?: unknown }> };
      if (Array.isArray(body.pools)) {
        const pools = body.pools.filter((pool): pool is { address: string; tokenAddress: string; symbol: string } =>
          typeof pool.address === 'string' && typeof pool.tokenAddress === 'string' && typeof pool.symbol === 'string');
        replaceIncipioPoolLabels(pools);
      }
      if (body.complete === false) {
        const delay = [ 5_000, 10_000, 20_000, 40_000 ][retryIndex] ?? 120_000;
        retryIndex++;
        schedule(delay);
      } else {
        retryIndex = 0;
        schedule(120_000);
      }
    } catch {
      // Seed labels remain available when the route is unavailable.
      schedule([ 5_000, 10_000, 20_000, 40_000 ][retryIndex++] ?? 120_000);
    } finally {
      readInFlight = false;
    }
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && readDue) void load();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  // The first read waits for a quiet page, so that it never stands before the search field or the first rows.
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => void load(), { timeout: 10_000 });
  else setTimeout(() => void load(), 3_000);
}

export default function useIncipioPools() {
  const snapshot = React.useSyncExternalStore(subscribeIncipioPools, getIncipioPoolsSnapshot, getIncipioPoolsSnapshot);

  React.useEffect(() => {
    startIncipioPoolLoader();
  }, []);

  return snapshot;
}
