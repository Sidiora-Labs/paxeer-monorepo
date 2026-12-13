'use client';

import { createContext, startTransition, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAccount, useConfig } from 'wagmi';
import { beginRecovery } from './early-refresh';
import {
  accountEpoch, accountSession, bindAccountSigner, clearAccountSession, finishAccountHandoff, installAccountSession, subscribeAccount,
  type AccountSession,
} from '@/widgets/profile/account-transport';
import type { PaxeerWallet } from './client';
import type { WalletSessionController } from './session';

// Display hint only. Never use a cookie address for account access.
export const RecoveryAddress = createContext<string | undefined>(undefined);

type Recovery = 'pending' | 'guest' | 'attempted' | 'checking-wallet' | 'invalid';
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

// A refresh replaces the gateway's access hash. Keep already authenticated tabs
// on the same session current without persisting bearer credentials.
function observeRotations(signer: PaxeerWallet | undefined, leaving: { current: boolean }) {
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
        installAccountSession(data.session, data.accessToken, current.epoch, signer ?? null);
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
  const hint = useContext(RecoveryAddress);
  const [state, setState] = useState<Recovery>('pending');
  const attempt = useRef<{ epoch: number; work: ReturnType<typeof beginRecovery> } | null>(null);

  // The initial disconnected snapshot precedes wagmi's mount scan. A transition
  // back to disconnected is its answer, including an empty list or a failed scan.
  useLayoutEffect(() => config.subscribe(s => s.status, (next, previous) => {
    if (next !== 'disconnected' || previous === 'disconnected') return;
    if (attempt.current || accountSession()) {
      attempt.current?.work.cancel();
      attempt.current = null;
      forgetRecovery();
      clearAccountSession(false);
      setState('attempted');
    }
  }), [config]);

  useEffect(() => {
    if (state !== 'pending') return;
    if (window.location.pathname === '/auth/callback' || (!attempt.current && !window.incipioRecovery && !csrfCookie())) {
      setState('guest');
      return;
    }
    const flight = attempt.current ??= {
      epoch: accountEpoch(),
      work: window.incipioRecovery ?? beginRecovery(hint),
    };
    delete window.incipioRecovery;
    let active = true;
    void flight.work.result.then(data => {
      if (!active || attempt.current !== flight) return;
      attempt.current = null;
      const { connections, current, status } = config.state;
      const connection = current ? connections.get(current) : undefined;
      const mismatch = status === 'connected' && (connection?.chainId !== 125 ||
        connection.accounts[0]?.toLowerCase() !== data?.session.wallet.toLowerCase());
      if (!data || mismatch || failed || flight.epoch !== accountEpoch() || !csrfCookie() ||
          !valid(data, data.session.wallet)) {
        if (data && (mismatch || failed)) forgetRecovery();
        flight.work.cancel();
        setState('attempted');
        return;
      }
      // Publish reads first. Binding the matching signer later preserves this
      // scope, its outstanding requests and the private query keys.
      installAccountSession(data.session, data.accessToken, flight.epoch, null, flight.work.reads);
      accountSession()?.signal.addEventListener('abort', flight.work.cancel, { once: true });
      setState('checking-wallet');
    }).catch(() => {
      if (active) {
        attempt.current = null;
        flight.work.cancel();
        setState('attempted');
      }
    });
    return () => { active = false; };
  }, [state, config, hint, failed]);

  const scope = useSyncExternalStore(subscribeAccount, accountSession, () => null);
  const checking = state === 'checking-wallet';
  const expected = checking ? scope?.session.wallet : hint;
  const rejected = (checking || state === 'pending') && (failed || (status === 'connected' && (
    chainId !== 125 || !address || (!!expected && expected.toLowerCase() !== address.toLowerCase()))));
  useLayoutEffect(() => {
    if (rejected) {
      attempt.current?.work.cancel();
      attempt.current = null;
      forgetRecovery();
      clearAccountSession(false);
      setState('attempted');
      return;
    }
    if (!checking) return;
    if (!scope || scope.signal.aborted) {
      setState('attempted');
      return;
    }
  }, [checking, rejected, scope]);

  // Batch the signer's publication with the principal barrier's passive
  // effect. Children subscribe again before the parent retires the handoff.
  useEffect(() => {
    if (!scope || scope.signal.aborted || rejected) return;
    if (state === 'attempted') {
      finishAccountHandoff(scope);
      return;
    }
    if (state !== 'checking-wallet') return;
    const current = sessions.current;
    if (signer && status === 'connected' && current?.chainId === 125 &&
        current.account.toLowerCase() === scope.session.wallet.toLowerCase() && current.connectorId === connector?.id) {
      bindAccountSigner(scope, signer);
      startTransition(() => setState('attempted'));
    }
  }, [state, rejected, status, signer, sessions, connector?.id, scope]);

  useEffect(() => observeRotations(signer, leaving), [signer]);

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
    const hide = () => {
      leaving.current = true;
      attempt.current?.work.cancel();
      attempt.current = null;
      clearAccountSession(false);
      setState('attempted');
    };
    const show = (event: PageTransitionEvent) => {
      leaving.current = false;
      if (event.persisted) setState('pending');
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);

  return <AccountRecovery.Provider value={rejected ? 'invalid' : state}>{children}</AccountRecovery.Provider>;
}
