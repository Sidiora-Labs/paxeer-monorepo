'use client';

import { useEffect, useRef } from 'react';
import { keccak256, toBytes } from 'viem';
import { useAccount } from 'wagmi';
import { toast } from 'sonner';
import { formatAddress } from '@/utils/format';

function announceWallet(message: string, address: string) {
  const phone = window.matchMedia?.('(max-width: 767px)').matches;
  toast.success(`${message}: ${formatAddress(address, 4)}`, {
    duration: 3000,
    position: phone ? 'top-center' : 'bottom-center',
    style: phone ? { marginTop: 'calc(var(--sl-header-height) + env(safe-area-inset-top, 0px))' } : undefined,
  });
}

const announced = new Set<string>();

/** Only the dialog that completed a user-initiated connection calls this. */
export function notifyWalletConnected(address: string) {
  const marker = `wallet-notice-${keccak256(toBytes(address.toLowerCase())).slice(2, 26)}`;
  const publish = () => {
    if (announced.has(marker)) return;
    try {
      // Session cookies span tabs and reloads. Keep the address itself out of request headers.
      if (document.cookie.split('; ').includes(`${marker}=1`)) return;
      document.cookie = `${marker}=1; Path=/; SameSite=Strict; Secure`;
    } catch {
      // Storage is disabled. Still deduplicate within this page.
    }
    announced.add(marker);
    announceWallet('Wallet connected', address);
  };
  // Serialize simultaneous dialog completions across tabs.
  if (navigator.locks) void navigator.locks.request(marker, publish).catch(publish);
  else publish();
}

export function useWalletToasts() {
  const { address, status } = useAccount();
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (status === 'connected' && address) {
      if (previous.current && previous.current.toLowerCase() !== address.toLowerCase()) {
        announceWallet('Wallet account changed', address);
      }
      previous.current = address;
    } else if (status === 'disconnected' && previous.current) {
      toast('Wallet disconnected', { description: 'Connect again to trade' });
      previous.current = undefined;
    }
  }, [status, address]);
}
