'use client';

import { useCallback, useMemo } from 'react';
import type { ShellRouteName } from '@/domains/shell';
import { defaultRoute } from './navigator';
import { useShell } from './useShell';

export interface ViewAdapters {
  onNavigate(name: ShellRouteName): void;
  onTokenDetail(token: string, symbol?: string): void;
  onTxDetail(hash: string): void;
  onSendToken(token: string): void;
  onBack(): void;
  onPaxscan(path?: string): void;
  onTokenTrade(pool: string): void;
}

/** The widget callbacks of views hosted unchanged, mapped onto the shell. */
export function useViewAdapters(): ViewAdapters {
  const shell = useShell();
  const { navigate, push, openSheet, pop, openExplorer, openTrade, holds } = shell;
  const onNavigate = useCallback(
    (name: ShellRouteName) => {
      if (holds.length > 0) return;
      navigate(defaultRoute(name));
    },
    [holds, navigate]
  );
  const onTokenDetail = useCallback(
    (token: string, symbol?: string) =>
      push({ name: 'token-detail', token, ...(symbol ? { symbol } : {}) }),
    [push]
  );
  const onTxDetail = useCallback(
    (hash: string) => openSheet({ name: 'tx-detail', hash }),
    [openSheet]
  );
  const onSendToken = useCallback(
    (token: string) => openSheet({ name: 'send', ...(token ? { token } : {}) }),
    [openSheet]
  );
  const onPaxscan = useCallback((path?: string) => openExplorer(path ?? ''), [openExplorer]);
  const onTokenTrade = useCallback((pool: string) => openTrade(pool), [openTrade]);
  return useMemo(
    () => ({
      onNavigate,
      onTokenDetail,
      onTxDetail,
      onSendToken,
      onBack: pop,
      onPaxscan,
      onTokenTrade,
    }),
    [onNavigate, onTokenDetail, onTxDetail, onSendToken, pop, onPaxscan, onTokenTrade]
  );
}
