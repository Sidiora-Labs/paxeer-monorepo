import React from 'react';

import config from 'configs/app';

import { getIncipioPoolsSnapshot, replaceIncipioPoolLabels, subscribeIncipioPools } from './incipioPools';

let loaderStarted = false;
function startIncipioPoolLoader() {
  if (loaderStarted) return;
  loaderStarted = true;
  const load = async() => {
    try {
      const response = await fetch(`${ config.app.basePath }/node-api/incipio-pools`);
      if (!response.ok) return;
      const body = await response.json() as { pools?: Array<{ address?: unknown; tokenAddress?: unknown; symbol?: unknown }> };
      if (Array.isArray(body.pools)) {
        const pools = body.pools.filter((pool): pool is { address: string; tokenAddress: string; symbol: string } =>
          typeof pool.address === 'string' && typeof pool.tokenAddress === 'string' && typeof pool.symbol === 'string');
        replaceIncipioPoolLabels(pools);
      }
    } catch { /* Seed labels remain available when the route is unavailable. */ }
  };
  // the first read waits for a quiet page, so that it never stands before the search field or the first rows
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => void load(), { timeout: 10_000 });
  else setTimeout(() => void load(), 3_000);
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void load();
  }, 120_000);
}

export default function useIncipioPools() {
  const snapshot = React.useSyncExternalStore(subscribeIncipioPools, getIncipioPoolsSnapshot, getIncipioPoolsSnapshot);

  React.useEffect(() => {
    startIncipioPoolLoader();
  }, []);

  return snapshot;
}
