'use client';

import { useEffect, useRef } from 'react';
import { useWalletState } from '@/providers/WalletProvider';
import { pendingSendRepository } from '@/platform/storage/repositories';
import { InterfaceWatch } from './InterfaceWatch';
import { useNotificationLifecycle } from './useNotificationLifecycle';

/**
 * Session services rendered once inside the shell provider: the notification
 * lifecycle, interface watch, and dropping a pending send when the active account changes.
 */
export function ShellServices(): JSX.Element {
  useNotificationLifecycle();
  const { activeAccount } = useWalletState();
  const previous = useRef<string | null>(null);
  useEffect(() => {
    const current = activeAccount?.address ?? null;
    if (previous.current !== null && previous.current !== current) {
      pendingSendRepository.remove();
    }
    previous.current = current;
  }, [activeAccount?.address]);
  return <InterfaceWatch />;
}
