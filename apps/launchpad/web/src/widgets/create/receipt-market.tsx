'use client';

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatUnits } from 'viem';
import { formatPrice, formatUsdl } from '@/utils/format';
import type { ReceiptFacts } from './receipt-facts';

type Launch = ReceiptFacts & { image?: File; launchedAt: number };
let latest: Launch | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Keep the local file in this tab only, outside the authoritative market cache.
export function rememberLaunch(launch: ReceiptFacts & { image?: File }) {
  latest = { ...launch, launchedAt: Date.now() };
  const current = latest;
  if (!launch.price) void launch.priceRead?.then(price => {
    if (!price || latest !== current) return;
    latest = { ...current, price };
    listeners.forEach(notify => notify());
  });
  clearTimeout(expiry);
  expiry = setTimeout(() => {
    latest = undefined;
    listeners.forEach(notify => notify());
  }, 30 * 60_000);
  listeners.forEach(notify => notify());
}

export function useLaunchReceipt(pool: string) {
  return useSyncExternalStore(subscribe, () => latest?.pool === pool.toLowerCase() ? latest : undefined, () => undefined);
}

export function ReceiptMarket({ launch, children }: { launch: ReceiptFacts & { image?: File }; children?: ReactNode }) {
  const [image, setImage] = useState('');
  useEffect(() => {
    if (!launch.image) return;
    const url = URL.createObjectURL(launch.image);
    setImage(url);
    return () => URL.revokeObjectURL(url);
  }, [launch.image]);
  const { price, supply, bought } = launch;
  return (
    <section className="mx-auto my-4 flex w-full max-w-3xl flex-col gap-5 rounded-lg bg-surface-1 p-5" aria-label="Creation receipt">
      <div className="flex items-center gap-3">
        {image ? (
          <img src={image} alt="" className="size-14 rounded-full object-cover" />
        ) : null}
        <div className="min-w-0">
          <h1 className="break-words text-xl font-semibold text-text">{launch.name}</h1>
          <p className="text-sm text-text-muted">{launch.symbol} · Created on Paxeer</p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-4 text-sm tabular-nums sm:flex sm:gap-10">
        <div><dt className="text-text-muted">Launch price</dt><dd>{price ? formatPrice(String(price)) : 'Updating'}</dd></div>
        <div><dt className="text-text-muted">Market cap at launch</dt><dd>{price && supply ? formatUsdl(price * supply / 10n ** 18n) : 'Updating'}</dd></div>
        {bought ? <div><dt className="text-text-muted">First buy</dt><dd>{formatUnits(bought, 6)} {launch.symbol}</dd></div> : null}
      </dl>
      <p role="status" className="text-sm text-text-muted">Your coin is live. Loading market data…</p>
      {children}
    </section>
  );
}

export function FinishDetails() {
  return <Link className="text-sm text-accent underline" href="/create">Finish saving the image and coin details</Link>;
}
