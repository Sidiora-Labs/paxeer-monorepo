'use client';

/**
 * A small, dismissible card on the Wallet tab: the standing way over to the new Paxeer Wallet at /next/ (served
 * beside the wallet, outside its /wallet/ scope). Its button does what the pop-up's does: it remembers the choice
 * and opens the new wallet. Dismissal is remembered on the device. It renders nothing until it has read that, so the
 * first paint never flickers.
 */

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { NEW_WALLET_URL, switchToNewWallet } from './newWalletChoice';
import { newWalletLocalStorage, newWalletStorageKeys } from './new-wallet-storage';

const { CARD_KEY: DISMISSED_KEY } = newWalletStorageKeys;

export function NewWalletCard({ className = '' }: { className?: string }) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    try {
      setShown(newWalletLocalStorage.getItem(DISMISSED_KEY) !== '1');
    } catch {
      setShown(true);
    }
  }, []);

  if (!shown) return null;

  const dismiss = () => {
    try {
      newWalletLocalStorage.setItem(DISMISSED_KEY, '1');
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
        <h2 className="text-[15px] font-semibold leading-5 text-pax-primary">Try the new Paxeer Wallet</h2>
        <p className="text-[13px] leading-[18px] text-pax-secondary">
          A new look for your wallet. Your accounts and funds are the same in both.
        </p>
        <a
          href={NEW_WALLET_URL}
          data-new-wallet-card-switch=""
          onClick={(event) => {
            event.preventDefault();
            switchToNewWallet();
          }}
          className="mt-1 inline-flex min-h-hit items-center self-start text-[15px] font-semibold text-pax-accent outline-none focus-visible:shadow-focus"
        >
          Switch to the new wallet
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
