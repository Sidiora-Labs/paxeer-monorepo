'use client';

/**
 * The former route hook, kept for its importers until their views move to the
 * shell interface. Implemented over `useShell`.
 */
import { useCallback, useMemo } from 'react';
import { SHELL_ROUTE_NAMES, type ShellRoute, type ShellRouteName } from '@/domains/shell';
import { defaultRoute, topRoute } from './navigator';
import { useShell } from './useShell';

export const APP_ROUTES = SHELL_ROUTE_NAMES;
export type AppRoute = ShellRouteName;

export interface AppRouteState {
  routeState: ShellRoute;
  route: AppRoute;
  setRoute: (route: AppRoute) => void;
  navigateRoute: (route: ShellRoute) => void;
  replaceRoute: (route: ShellRoute) => void;
  goBack: (fallback?: ShellRoute) => void;
  tokenDetailId: string;
  tokenDetailSymbol: string;
  txDetailHash: string;
  sendTokenId: string;
  navigateToSend: (tokenAddress?: string) => void;
  navigateToToken: (id: string, symbol?: string) => void;
  navigateToTx: (hash: string) => void;
}

export function useAppRoute(): AppRouteState {
  const shell = useShell();
  const { location, navigate, replace, pop, push, openSheet, holds } = shell;
  const routeState = topRoute(location);

  const setRoute = useCallback(
    (name: AppRoute) => {
      const token = routeState.name === 'token-detail' ? routeState.token : undefined;
      navigate(name === 'swap' && token ? { name: 'swap', token } : defaultRoute(name));
    },
    [navigate, routeState]
  );
  const replaceRoute = useCallback((next: ShellRoute) => replace(next), [replace]);
  const goBack = useCallback(
    (fallback?: ShellRoute) => {
      if (holds.length > 0) return;
      const atRoot =
        location.sheets.length === 0 && location.overlay === null && location.stack.length <= 1;
      if (atRoot && fallback) replace(fallback);
      else pop();
    },
    [holds, location, pop, replace]
  );
  const navigateToSend = useCallback(
    (token?: string) => openSheet({ name: 'send', ...(token ? { token } : {}) }),
    [openSheet]
  );
  const navigateToToken = useCallback(
    (token: string, symbol?: string) =>
      push({ name: 'token-detail', token, ...(symbol ? { symbol } : {}) }),
    [push]
  );
  const navigateToTx = useCallback(
    (hash: string) => openSheet({ name: 'tx-detail', hash }),
    [openSheet]
  );

  return useMemo(() => {
    const tokenDetail = routeState.name === 'token-detail' ? routeState : null;
    const transaction = routeState.name === 'tx-detail' ? routeState : null;
    return {
      routeState,
      route: routeState.name,
      setRoute,
      navigateRoute: navigate,
      replaceRoute,
      goBack,
      tokenDetailId: tokenDetail?.token ?? '',
      tokenDetailSymbol: tokenDetail?.symbol ?? '',
      txDetailHash: transaction?.hash ?? '',
      sendTokenId: routeState.name === 'send' ? (routeState.token ?? '') : '',
      navigateToSend,
      navigateToToken,
      navigateToTx,
    };
  }, [
    routeState,
    setRoute,
    navigate,
    replaceRoute,
    goBack,
    navigateToSend,
    navigateToToken,
    navigateToTx,
  ]);
}
