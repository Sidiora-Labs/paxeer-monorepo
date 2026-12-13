'use client';

import type { CreationController } from './creation-controller';
import type { LaunchAttempt } from './creation-storage';
import { continuePublication } from './launch-publication';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatPrice, formatTokenAmount, formatUsdl } from '@/utils/format';
import type { ReceiptFacts } from './receipt-facts';

type Launch = ReceiptFacts & {
  image?: File;
  launchedAt: number;
  published?: boolean;
  message?: string;
  retry?: () => void;
};
let latest: Launch | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
let publication: { controller: CreationController; stop: () => void } | undefined;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function ownsPublication(controller: CreationController) {
  return publication?.controller === controller;
}

export function rememberLaunch(
  launch: ReceiptFacts & { image?: File },
  controller: CreationController,
  attempt: LaunchAttempt,
) {
  publication?.stop();
  publication = undefined;
  latest = { ...launch, launchedAt: Date.now() };
  const update = (patch: Partial<Launch>) => {
    if (latest?.pool !== launch.pool) return;
    latest = { ...latest, ...patch };
    listeners.forEach(notify => notify());
  };
  if (!launch.price) void launch.priceRead?.then(price => {
    if (price) update({ price });
  });
  const owner = { controller, stop: () => controller.dispose() };
  publication = owner;
  const start = (image?: File) => {
    if (publication !== owner) return;
    update({ image });
    owner.stop = continuePublication(controller, attempt, image,
      (message, retry) => update({ message, retry, published: controller.state.publicationVerified }));
  };
  if (launch.image) start(launch.image);
  else void controller.storedImage(attempt).then(file => start(file ?? undefined));
  clearTimeout(expiry);
  expiry = setTimeout(() => {
    publication?.stop();
    publication = undefined;
    latest = undefined;
    listeners.forEach(notify => notify());
  }, 30 * 60_000);
  listeners.forEach(notify => notify());
}

export function useLaunchReceipt(pool: string) {
  return useSyncExternalStore(subscribe, () => latest?.pool === pool.toLowerCase() ? latest : undefined, () => undefined);
}

export function ReceiptMarket({ launch, children }: { launch: ReceiptFacts & { image?: File }; children?: ReactNode }) {
  // The short receipt replaces a form scrolled down to the submit button.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [launch.pool]);
  const [image, setImage] = useState('');
  useEffect(() => {
    if (!launch.image) return;
    const url = URL.createObjectURL(launch.image);
    setImage(url);
    return () => URL.revokeObjectURL(url);
  }, [launch.image]);
  const { price, supply, bought } = launch;
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-3 rounded-lg bg-surface-1 p-4" aria-label="Creation receipt">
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
        {bought ? <div className="col-span-2 break-words"><dt className="text-text-muted">First buy</dt><dd>{formatTokenAmount(bought, 6, { compact: false, maxFraction: 6 })} {launch.symbol}</dd></div> : null}
      </dl>
      <p role="status" className="text-sm text-text-muted">Your coin is live.</p>
      {children}
    </section>
  );
}

export function FinishDetails({ launch, preview = false }: { launch: Launch; preview?: boolean }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!preview || !launch.image) return;
    const url = URL.createObjectURL(launch.image);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [preview, launch.image]);
  return (
    <div className="flex items-center gap-2 text-sm text-text-muted" role="status">
      {src && <img src={src} alt={launch.name} className="size-10 rounded-full object-cover" />}
      {launch.message}
      {launch.retry && <button className="text-accent underline" onClick={launch.retry}>Retry</button>}
    </div>
  );
}
