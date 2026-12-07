'use client';

/**
 * A small, dismissible card on the Wallet tab that leads to the preview of the new Paxeer Wallet at /next/
 * (served beside the wallet, outside its /wallet/ scope). Dismissal is remembered on the device.
 * It renders nothing until it has read that choice, so the first paint never flickers.
 */

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

const DISMISSED_KEY = 'paxport.newWalletCard.dismissed';

export function NewWalletCard({ className = '' }: { className?: string }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    try {
      setShown(window.localStorage.getItem(DISMISSED_KEY) !== '1');
    } catch {
      setShown(true);
    }
  }, []);

  if (!shown) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      /* the card simply returns next time */
    }
    setShown(false);
  };

  return (
    <section
      aria-label="The new Paxeer Wallet"
      data-new-wallet-card=""
      className={`relative flex items-start gap-3 rounded-card bg-pax-card p-4 pr-12 ${className}`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-[15px] font-semibold leading-5 text-pax-primary">
          The new Paxeer Wallet is on its way
        </h2>
        <p className="text-[13px] leading-[18px] text-pax-secondary">
          See its screens as they are built. A preview with sample data.
        </p>
        <a
          href="/next/"
          className="mt-1 inline-flex min-h-hit items-center self-start text-[15px] font-semibold text-pax-accent outline-none focus-visible:shadow-focus"
        >
          See the preview
        </a>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="absolute right-2 top-2 inline-flex size-control-sm items-center justify-center rounded-full text-pax-secondary outline-none hover:bg-pax-state-hover hover:text-pax-primary focus-visible:shadow-focus"
      >
        <X aria-hidden="true" className="size-icon-md" />
      </button>
    </section>
  );
}
