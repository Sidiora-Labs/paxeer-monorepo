'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useAccount, useConnect } from 'wagmi';
import { ArrowRight, CircleAlert, LoaderCircle } from 'lucide-react';
import { Button, NoticeBar } from '@/ui/primitives';
import { buttonClass } from '@/ui/primitives/button';
import {
  PAXEER_CONNECTOR_ID,
  usePaxeerOptional,
  type SignInProvider,
} from '@/core/wallet-sdk/embedded_sdk/embedded';

export const PAXEER_RETURN_KEY = 'paxeer:return';

const OAUTH_PROVIDERS: ReadonlyArray<{ id: SignInProvider; label: string }> = [
  { id: 'google', label: 'Google' },
  { id: 'github', label: 'GitHub' },
];

/** Remember where the user was so /auth/callback can return them after the OAuth round-trip. */
export function rememberReturnPath(): void {
  try {
    const path = `${window.location.pathname}${window.location.search}`;
    if (path.startsWith('/auth/')) return;
    window.sessionStorage.setItem(PAXEER_RETURN_KEY, path);
    // Mail clients commonly open links in a separate tab.
    window.localStorage.setItem(PAXEER_RETURN_KEY, path);
  } catch {
    /* storage unavailable: callback falls back to "/" */
  }
}

let callbackTarget: string | undefined;
export function readReturnPath(): string {
  if (callbackTarget) return callbackTarget;
  try {
    const stored = window.sessionStorage.getItem(PAXEER_RETURN_KEY) ?? window.localStorage.getItem(PAXEER_RETURN_KEY);
    window.sessionStorage.removeItem(PAXEER_RETURN_KEY);
    window.localStorage.removeItem(PAXEER_RETURN_KEY);
    if (!stored?.startsWith('/') || stored.startsWith('//') || stored.includes('\\')) return '/';
    const target = new URL(stored, window.location.origin);
    return callbackTarget = target.origin === window.location.origin && !target.pathname.startsWith('/auth/') ? stored : '/';
  } catch {
    return '/';
  }
}

/**
 * Connects wagmi to the Paxeer embedded connector once a Supabase session is
 * present and no other wallet is connected. Mounted inside the sign-in dialog
 * and the auth callback page, so a user returning from a magic link or OAuth
 * redirect lands in the normal "sign" step without choosing a wallet.
 */
export function useEmbeddedAutoConnect(enabled = true): {
  connecting: boolean;
  error: string | null;
  retry(): void;
} {
  const paxeer = usePaxeerOptional();
  return useEmbeddedConnection(enabled, paxeer?.isAuthenticated ? paxeer.user?.id ?? null : null);
}

export function useEmbeddedConnection(enabled: boolean, identity: string | null, connectorId = PAXEER_CONNECTOR_ID): { connecting: boolean; error: string | null; retry(): void } {
  const { connectors, connectAsync } = useConnect();
  const { isConnected, status } = useAccount();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const attempted = useRef<string | null>(null);
  const generation = useRef(0);
  const connector = connectors.find((candidate) => candidate.id === connectorId);
  const ready = Boolean(
    enabled && identity && connector && !isConnected && status === 'disconnected'
  );

  useEffect(() => {
    generation.current++;
    attempted.current = null;
    setConnecting(false);
    setError(null);
    return () => { generation.current++; };
  }, [enabled, identity]);

  useEffect(() => {
    if (!ready || !connector) return;
    const attempt = `${connector.id}:${retryTick}`;
    if (attempted.current === attempt) return;
    attempted.current = attempt;
    const observed = generation.current;
    setConnecting(true);
    void connectAsync({ connector })
      .then(() => {
        if (observed === generation.current) setError(null);
      })
      .catch((failure: unknown) => {
        if (observed === generation.current) {
          console.error('[sign-in] embedded wallet connect failed:', failure);
          setError("Couldn't connect your wallet. Try again");
        }
      })
      .finally(() => {
        if (observed === generation.current) setConnecting(false);
      });
  }, [ready, connector, connectAsync, retryTick]);

  return { connecting, error, retry: () => { setError(null); setRetryTick(value => value + 1); } };
}

interface EmbeddedSignInProps {
  disabled?: boolean;
}

/**
 * Email and social sign-in for the Paxeer Embedded Wallet. Renders nothing
 * when the deployment has no Supabase configuration, so the dialog stays
 * wallet-only there without a code change.
 */
export default function EmbeddedSignIn({ disabled = false }: EmbeddedSignInProps) {
  const paxeer = usePaxeerOptional();
  const emailId = useId();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState<SignInProvider | null>(null);
  const auto = useEmbeddedAutoConnect(Boolean(paxeer?.wallet));

  if (!paxeer || !paxeer.wallet) return null;

  const busy = disabled || paxeer.authBusy || auto.connecting || redirecting !== null;

  const submitEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setLocalError('Enter a valid email');
      return;
    }
    setLocalError(null);
    rememberReturnPath();
    const result = await paxeer.signInWithEmail(trimmed);
    if (result.ok) setSent(true);
    else {
      setLocalError(result.error ?? "Couldn't send the email. Try again.");
    }
  };

  const startOAuth = async (provider: SignInProvider) => {
    if (busy) return;
    setLocalError(null);
    setRedirecting(provider);
    rememberReturnPath();
    try {
      await paxeer.signInWithOAuth(provider);
    } catch (failure: unknown) {
      console.error('[sign-in] social sign-in failed:', failure);
      setLocalError("Couldn't start sign-in. Try again");
      setRedirecting(null);
    }
  };

  if (paxeer.session || paxeer.isAuthenticated) {
    return (
      <section
        aria-label="Embedded wallet"
        className="flex flex-col gap-2 rounded-sm border border-surface-3 p-4"
      >
        <p className="text-sm text-text">
          Paxeer account {paxeer.user?.email ?? 'your Paxeer account'}.
        </p>
        {paxeer.authError ? (
          <>
            <p role="alert" className="text-sm text-danger">{paxeer.authError}</p>
            <Button variant="secondary" onClick={paxeer.refresh} disabled={busy}>Try again</Button>
          </>
        ) : !auto.error && <p role="status" className="text-xs text-text-muted">Connecting your wallet...</p>}
        {auto.error ? (
          <NoticeBar tone="danger" surface={2} wrap>
            {auto.error}
            <Button variant="ghost" size="sm" disabled={busy} onClick={auto.retry}>Try connecting again</Button>
          </NoticeBar>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            void paxeer.signOut();
          }}
        >
          Use a different account
        </Button>
      </section>
    );
  }

  const [firstProvider, ...otherProviders] = OAUTH_PROVIDERS;
  const errorId = `${emailId}-error`;
  const providerButton = (provider: (typeof OAUTH_PROVIDERS)[number], prominent: boolean) => (
    <Button
      key={provider.id}
      variant={prominent ? 'inverse' : 'secondary'}
      size="md"
      fullWidth
      className="min-h-10 h-10"
      loading={redirecting === provider.id}
      disabled={busy}
      onClick={() => {
        void startOAuth(provider.id);
      }}
      aria-label={`Continue with ${provider.label}`}
    >
      {prominent ? `Continue with ${provider.label}` : provider.label}
    </Button>
  );

  return (
    <section aria-label="Email or social sign-in" className="flex flex-col gap-2">
      <h3 className="text-lg font-semibold text-text">Sign in with Paxport</h3>
      <p className="text-sm text-text-muted">Sign in with email or a social account. No extension needed.</p>
      <p className="text-sm text-text-muted">Already use <a href="https://paxportwallet.com/" target="_blank" rel="noopener noreferrer" className="text-accent underline">Paxport</a>? Sign in with the same account to open your wallet.</p>
      <div className="flex flex-col gap-2" role="group" aria-label="Social sign-in">
        {firstProvider ? providerButton(firstProvider, true) : null}
        <div className="flex flex-col gap-2">
          {otherProviders.map((provider) => providerButton(provider, false))}
        </div>
      </div>
      {sent ? (
        <form className="flex flex-col gap-2" onSubmit={event => {
          event.preventDefault();
          if (!busy && code.trim()) void paxeer.verifyEmailCode(email.trim(), code.trim());
        }}>
          <p role="status" className="break-words text-sm text-text">
            Check {email.trim()}. Open the sign-in link in this browser or enter the code from the email.
          </p>
          <input aria-label="Email code" autoComplete="one-time-code" inputMode="numeric"
            className="sl-field min-h-10 rounded-sm px-3 text-base" placeholder="Email code"
            value={code} onChange={event => setCode(event.target.value)} disabled={busy} />
          <Button type="submit" variant="primary" disabled={busy || !code.trim()}>Verify code</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { setSent(false); setCode(''); }}>
            Change email or request a new one
          </Button>
        </form>
      ) : (
        <form
          aria-label="Email sign-in"
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            void submitEmail(event);
          }}
          noValidate
        >
          <label htmlFor={emailId} className="sr-only">Email</label>
          <div data-slot="sign-in-email-row" className="flex items-stretch gap-2">
            <div
              data-slot="sign-in-email-field"
              className="sl-field flex min-h-10 min-w-0 flex-1 items-center rounded-sm px-3 transition-colors duration-fast"
            >
              <input
                id={emailId}
                name={emailId}
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                disabled={busy}
                aria-invalid={localError ? true : undefined}
                aria-describedby={localError ? errorId : undefined}
                onChange={(event) => setEmail(event.target.value)}
                className="min-w-0 flex-1 bg-transparent text-base text-text outline-none placeholder:text-text-faint disabled:text-text-disabled"
              />
            </div>
            <button
              type="submit"
              aria-label="Send sign-in link"
              aria-busy={paxeer.authBusy && redirecting === null ? true : undefined}
              disabled={busy}
              className={buttonClass({ variant: 'secondary', className: 'w-10 min-h-10 shrink-0 self-stretch px-0 py-0' })}
            >
              {paxeer.authBusy && redirecting === null ? (
                <LoaderCircle aria-hidden="true" className="size-icon-md animate-spin" />
              ) : (
                <ArrowRight aria-hidden="true" className="size-icon-md" />
              )}
            </button>
          </div>
          {localError ? (
            <p id={errorId} role="alert" className="inline-flex items-center gap-1 text-xs text-danger">
              <CircleAlert aria-hidden="true" className="size-icon-sm shrink-0" />
              {localError}
            </p>
          ) : null}
        </form>
      )}
      {paxeer.authError && !localError ? (
        <NoticeBar tone="danger" surface={2} wrap>
          {paxeer.authError}
        </NoticeBar>
      ) : null}
    </section>
  );
}
