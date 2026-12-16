'use client';

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  configuredBase,
  processPwaNetworkEnv,
  type PwaNetworkEnv,
  type PwaNetworkEnvName,
} from '@/pwa/config';
import { useWallet } from '@/wallet/WalletProvider';
import {
  createConnectRuntime,
  type ConnectApprovalPort,
  type ConnectRuntime,
  type ConnectSnapshot,
} from './runtime';

export const ConnectApprovalContext = createContext<ConnectApprovalPort | null>(null);
export const ConnectRuntimeContext = createContext<ConnectRuntime | null>(null);
const empty: ConnectSnapshot = { accounts: [], error: false, connecting: false };
const subscribeEmpty = () => () => {};
const emptySnapshot = () => empty;

export function ConnectProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet();
  const approval = useContext(ConnectApprovalContext);
  const baseUrl = configuredBase(
    'NEXT_PUBLIC_PAXEER_CONNECT_API' as PwaNetworkEnvName,
    {
      ...processPwaNetworkEnv(),
      NEXT_PUBLIC_PAXEER_CONNECT_API: process.env.NEXT_PUBLIC_PAXEER_CONNECT_API,
    } as PwaNetworkEnv
  );
  const runtime = useMemo(
    () =>
      baseUrl && approval
        ? createConnectRuntime({
            baseUrl,
            approval,
            target: typeof window === 'undefined' ? undefined : window,
          })
        : null,
    [baseUrl, approval]
  );
  const currentWallet = useRef(wallet);
  currentWallet.current = wallet;
  useLayoutEffect(() => {
    runtime?.update(wallet);
  }, [runtime, wallet]);
  useEffect(() => {
    runtime?.update(currentWallet.current);
    runtime?.start();
    return () => runtime?.stop();
  }, [runtime]);
  return createElement(ConnectRuntimeContext.Provider, { value: runtime }, children);
}

export function useConnect() {
  const runtime = useContext(ConnectRuntimeContext);
  const state = useSyncExternalStore(
    runtime?.subscribe ?? subscribeEmpty,
    runtime?.getSnapshot ?? emptySnapshot,
    emptySnapshot
  );
  return useMemo(
    () => ({
      ...state,
      enabled: runtime !== null,
      sessions: state.accounts.flatMap(({ account, sessions }) =>
        sessions.map((session) => ({ ...session, account }))
      ),
      token: (accountId?: string) => runtime?.token(accountId) ?? null,
      getToken: (accountId?: string) => runtime?.token(accountId) ?? null,
      pair: (pairing: Parameters<ConnectRuntime['pair']>[0]) => {
        if (!runtime) return Promise.reject(new Error('dApp connections are unavailable.'));
        return runtime.pair(pairing);
      },
      refresh: () => runtime?.refreshSessions() ?? Promise.resolve(),
      refreshSessions: () => runtime?.refreshSessions() ?? Promise.resolve(),
      revoke: (accountId: string, topic: string) =>
        runtime?.revoke(accountId, topic) ?? Promise.resolve(),
      revokeAll: () => runtime?.revokeAll() ?? Promise.resolve(),
    }),
    [runtime, state]
  );
}
