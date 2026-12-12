'use client';

import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount, useConfig } from 'wagmi';
import {
  accountEpoch, accountSession, clearAccountSession, installAccountSession, subscribeAccount,
  type AccountSession,
} from '@/widgets/profile/account-transport';
import type { PaxeerWallet } from './client';
import type { WalletSessionController } from './session';

type Recovery = 'pending' | 'guest' | 'attempted';
export const AccountRecovery = createContext<Recovery>('guest');

function csrfCookie() {
  return document.cookie.match(/(?:^|;\s*)__Host-kindle_csrf=([a-f0-9]{64})(?:;|$)/i)?.[1];
}

function forgetRecovery() {
  document.cookie = '__Host-kindle_csrf=; Path=/; Secure; Max-Age=0; SameSite=Lax';
}

type Credentials = Pick<AccountSession, 'session' | 'accessToken'>;

function valid({ session, accessToken }: Credentials, address: string) {
  return typeof accessToken === 'string' && !!accessToken && !!session?.sessionId &&
    typeof session.wallet === 'string' && session.wallet.toLowerCase() === address.toLowerCase() && !session.revokedAt &&
    Date.parse(session.accessExpiresAt) > Date.now() + 60_000 &&
    Date.parse(session.refreshExpiresAt) > Date.now();
}

async function recover(address: string, signer: PaxeerWallet, signal: AbortSignal) {
  const epoch = accountEpoch();
  const refresh = async () => {
    // Read inside the lock. Each successful rotation consumes the old cookie.
    const csrf = csrfCookie();
    if (!csrf || signal.aborted || accountEpoch() !== epoch) return;
    const response = await fetch(new URL('/v2/auth/sessions:refresh', window.location.origin).href, {
      method: 'POST', body: '{}', signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    });
    if (signal.aborted || accountEpoch() !== epoch) return;
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && csrfCookie() === csrf) forgetRecovery();
      return;
    }
    const { data }: { data: Credentials } = await response.json();
    if (signal.aborted || accountEpoch() !== epoch) return;
    if (!data || !valid(data, address)) {
      forgetRecovery();
      return;
    }
    installAccountSession(data.session, data.accessToken, epoch, signer);
  };
  if (navigator.locks) await navigator.locks.request('incipio-session-refresh', { signal }, refresh);
  else await refresh();
}

// A refresh replaces the gateway's access hash. Keep already authenticated tabs
// on the same session current without persisting bearer credentials.
function observeRotations(signer: PaxeerWallet, leaving: { current: boolean }) {
  let channel: BroadcastChannel | undefined;
  let previous: AccountSession | null = null;
  let token: string | undefined;
  const update = () => {
    const scope = accountSession();
    if (!scope) {
      if (previous && !leaving.current) forgetRecovery();
      previous = null;
      channel?.close();
      channel = undefined;
      return;
    }
    if (previous?.session.sessionId !== scope.session.sessionId) {
      channel?.close();
      try {
        channel = new BroadcastChannel('incipio-access-' + scope.session.sessionId);
      } catch { channel = undefined; }
      if (channel) channel.onmessage = ({ data }: MessageEvent<Credentials>) => {
        const current = accountSession();
        if (!current || !data || !valid(data, current.session.wallet) ||
          current.session.sessionId !== data.session.sessionId || current.accessToken === data.accessToken ||
          Date.parse(data.session.accessExpiresAt) < Date.parse(current.session.accessExpiresAt)) return;
        token = data.accessToken;
        installAccountSession(data.session, data.accessToken, current.epoch, signer);
      };
    }
    previous = scope;
    if (token === scope.accessToken) return;
    token = scope.accessToken;
    channel?.postMessage({ session: scope.session, accessToken: token });
  };
  const unsubscribe = subscribeAccount(update);
  update();
  return () => { unsubscribe(); channel?.close(); };
}

export function AccountRecoveryProvider({ sessions, signer, failed, children }: {
  sessions: WalletSessionController;
  signer?: PaxeerWallet;
  failed: boolean;
  children: ReactNode;
}) {
  const leaving = useRef(false);
  const config = useConfig();
  const { status, address, chainId, connector } = useAccount();
  const [state, setState] = useState<Recovery>('pending');

  useEffect(() => {
    if (state !== 'pending') return;
    if (!csrfCookie() || window.location.pathname === '/auth/callback') {
      setState('guest');
      return;
    }
    // Without an SSR cookie wagmi starts disconnected, then connects on mount.
    const stop = config.subscribe(s => s.status, next => {
      if (next === 'disconnected') setState('attempted');
    });
    const timeout = setTimeout(() => setState('attempted'), 15_000);
    return () => { stop(); clearTimeout(timeout); };
  }, [config, state]);

  useEffect(() => {
    if (state !== 'pending' || !csrfCookie() || status !== 'connected' || !address ||
      window.location.pathname === '/auth/callback') return;
    if (chainId !== 125 || failed || accountSession()) {
      setState('attempted');
      return;
    }
    if (!signer || !sessions.current) return;
    const scope = sessions.capture();
    if (scope.account.toLowerCase() !== address.toLowerCase() || scope.chainId !== 125) return;
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, scope.signal]);
    const changed = () => {
      forgetRecovery();
      setState('attempted');
    };
    scope.signal.addEventListener('abort', changed, { once: true });
    void recover(address, signer, signal).catch(() => {
      // A network failure leaves the cookie available for the next document.
    }).finally(() => { if (!abort.signal.aborted) setState('attempted'); });
    return () => {
      scope.signal.removeEventListener('abort', changed);
      abort.abort();
    };
  }, [state, status, address, chainId, failed, signer, sessions]);

  useEffect(() => {
    if (!signer) return;
    return observeRotations(signer, leaving);
  }, [signer]);

  useEffect(() => {
    if (connector?.id !== 'injected') return;
    const remember = () => {
      const scope = accountSession();
      if (!scope) return;
      // wagmi normally stores this boolean only until browser exit.
      document.cookie = 'wagmi.injected.connected=true; Path=/; Secure; SameSite=Lax; Expires=' +
        new Date(scope.session.refreshExpiresAt).toUTCString();
    };
    remember();
    return subscribeAccount(remember);
  }, [connector?.id]);

  useEffect(() => {
    const hide = () => { leaving.current = true; clearAccountSession(false); };
    const show = (event: PageTransitionEvent) => { leaving.current = false; if (event.persisted) setState('pending'); };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);

  return <AccountRecovery.Provider value={state}>{children}</AccountRecovery.Provider>;
}
