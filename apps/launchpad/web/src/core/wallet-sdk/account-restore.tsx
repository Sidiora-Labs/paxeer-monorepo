'use client';

import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount, useConfig } from 'wagmi';
import { reconnect } from 'wagmi/actions';
import {
  accountEpoch, accountSession, clearAccountSession, installAccountSession, subscribeAccount, withSessionRotation,
  type AccountSession,
} from '@/widgets/profile/account-transport';
import { getInjectedProvider, type PaxeerWallet } from './client';
import type { WalletSessionController } from './session';

// Display hint only. Never use a cookie address for account access.
export const RecoveryAddress = createContext<string | undefined>(undefined);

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

function recover(address: string, epoch: number) {
  return withSessionRotation(async () => {
    let csrf = csrfCookie();
    if (!csrf || accountEpoch() !== epoch) return;
    // Once dispatched, the gateway can have consumed the cookie even if a
    // wallet event invalidates the signer. Always finish receiving the rotation.
    const send = (token: string) => fetch(new URL('/v2/auth/sessions:refresh', window.location.origin).href, {
      method: 'POST', body: '{}', keepalive: true, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    });
    let response = await send(csrf);
    // WebKit can send a peer's rotated cookie before document.cookie catches
    // up. A CSRF refusal happens before consumption. Never replay on ambiguity.
    const latest = csrfCookie();
    if (response.status === 403 && latest && latest !== csrf && accountEpoch() === epoch) {
      csrf = latest;
      response = await send(csrf);
    }
    if (accountEpoch() !== epoch) return;
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && csrfCookie() === csrf) forgetRecovery();
      return;
    }
    const { data }: { data: Credentials } = await response.json();
    if (accountEpoch() !== epoch) return;
    if (!data || !valid(data, address)) {
      forgetRecovery();
      return;
    }
    return data;
  });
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
  const [state, setState] = useState<Recovery | 'waiting'>('pending');
  const attempt = useRef<{ address: string; epoch: number; result: ReturnType<typeof recover> } | null>(null);
  const checkedProvider = useRef<ReturnType<typeof getInjectedProvider>>(null);

  useEffect(() => {
    if (state !== 'pending' && state !== 'waiting') return;
    if (!csrfCookie() || window.location.pathname === '/auth/callback') {
      setState('guest');
      return;
    }
    if (status === 'connected') {
      if (state === 'waiting') setState('pending');
      return;
    }
    // A disconnected result from wagmi's mount pass can precede injection.
    // Reconnect only authorized connectors, without asking for permissions.
    const announced = () => {
      if (config.state.status !== 'disconnected' || !csrfCookie()) return;
      checkedProvider.current = getInjectedProvider();
      void reconnect(config).catch(() => setState('waiting'));
    };
    // Injection can race the end of wagmi's initial connector scan.
    if (status === 'disconnected' && getInjectedProvider() !== checkedProvider.current) announced();
    window.addEventListener('ethereum#initialized', announced);
    window.addEventListener('eip6963:announceProvider', announced);
    return () => {
      window.removeEventListener('ethereum#initialized', announced);
      window.removeEventListener('eip6963:announceProvider', announced);
    };
  }, [config, state, status]);

  useEffect(() => {
    if (state !== 'pending' || status === 'connected') return;
    // Bound the placeholder, while allowing an authorized wallet to appear later.
    const timeout = setTimeout(() => setState('waiting'), 15_000);
    return () => clearTimeout(timeout);
  }, [state, status]);

  useEffect(() => {
    if (state !== 'pending') {
      attempt.current = null;
      return;
    }
    if (status !== 'connected' || !address || !csrfCookie() || window.location.pathname === '/auth/callback') return;
    if (attempt.current && attempt.current.address !== address.toLowerCase()) {
      forgetRecovery();
      setState('attempted');
      return;
    }
    if (chainId !== 125 || failed || accountSession()) {
      setState('attempted');
      return;
    }
    if (!signer || !sessions.current) return;
    const scope = sessions.capture();
    if (scope.account.toLowerCase() !== address.toLowerCase() || scope.chainId !== 125) return;

    // A repeat accountsChanged can replace the scope during cache cleanup.
    // Only the latest matching signer may publish this document's result.
    const epoch = accountEpoch();
    const work = attempt.current ??= { address: address.toLowerCase(), epoch, result: recover(address, epoch) };
    let active = true;
    void work.result.then(data => {
      if (!active || !data || accountEpoch() !== work.epoch || !csrfCookie()) return;
      const current = sessions.current;
      if (current?.account.toLowerCase() !== work.address || current.chainId !== 125 ||
          current.connectorId !== connector?.id) return;
      installAccountSession(data.session, data.accessToken, work.epoch, signer);
    }).catch(() => {
      // A transport failure leaves the cookie available for a subsequent load.
    }).finally(() => { if (active) setState('attempted'); });
    return () => { active = false; };
  }, [state, status, address, chainId, failed, signer, sessions, connector?.id]);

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

  return <AccountRecovery.Provider value={state === 'waiting' ? 'attempted' : state}>{children}</AccountRecovery.Provider>;
}
