'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useWalletActions, useWalletState } from '@/providers/WalletProvider';
import {
  startNotificationTriggers,
  stopNotificationTriggers,
  handleTxCount,
} from '@/lib/notification-triggers';
import { useTxCountQuery } from '@/lib/queries/txCount';
import { synchronizeAccountStorage } from '@/platform/storage/account-lifecycle';
import { notificationStateRepository } from '@/platform/storage/repositories';
import { reportBackgroundFailure } from '@/platform/status/background-failures';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * Wires the notification trigger lifecycle to the active wallet session.
 *
 * - Starts triggers when a session becomes active, stops on lock/unmount.
 * - Subscribes to useTxCountQuery (60 s poll via TanStack Query) and
 *   forwards each new count to handleTxCount for comparison + notification.
 */
export function useNotificationLifecycle(): void {
  const { activeAccount, accounts, ready } = useWalletState();
  const { status } = useWallet();
  const { getSigner } = useWalletActions();
  const signMessage = useCallback(
    async (text: string) => (await getSigner()).signMessage(text),
    [getSigner]
  );
  const accountAddress = activeAccount?.address.toLowerCase() ?? null;
  const address = status === 'ready' ? (accountAddress ?? undefined) : undefined;
  const observedAccount = useRef<string | null>(null);

  useLayoutEffect(() => {
    observedAccount.current = null;
  }, [address]);

  useLayoutEffect(() => {
    if (ready) synchronizeAccountStorage(accounts, accountAddress);
  }, [ready, accounts, accountAddress]);

  const { data: txCount } = useTxCountQuery(address);

  useEffect(() => {
    if (!address) {
      stopNotificationTriggers();
      return;
    }
    void startNotificationTriggers(address, signMessage).catch(() => {
      reportBackgroundFailure({
        domain: 'platform',
        kind: 'unavailable',
        code: 'NOTIFICATION_START_FAILED',
        message: 'Notifications could not be started.',
        retryable: true,
      });
    });
    return () => stopNotificationTriggers();
  }, [address, signMessage]);

  useEffect(() => {
    if (!address) {
      observedAccount.current = null;
      return;
    }
    if (txCount !== undefined && address) {
      const continuing = observedAccount.current === address;
      notificationStateRepository.update(
        (current) => ({ ...current, lastTxCount: txCount }),
        address
      );
      observedAccount.current = address;
      if (continuing) void handleTxCount(txCount);
    }
  }, [txCount, address]);
}
