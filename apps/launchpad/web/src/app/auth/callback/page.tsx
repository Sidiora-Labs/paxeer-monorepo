'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LogIn, TriangleAlert } from 'lucide-react';
import { Button, EmptyState, Skeleton } from '@/ui/primitives';
import { useAccount } from 'wagmi';
import { openAuthModal } from '@/shell/auth-modal-store';
import { readReturnPath, useEmbeddedAutoConnect } from '@/shell/embedded-sign-in';
import { PAXEER_CONNECTOR_ID, usePaxeerOptional } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { authCallbackState } from '@/shell/auth-callback-state';

/** The longest returned error description the page shows. */
const DESCRIPTION_LIMIT = 200;
const FALLBACK_DESCRIPTION = 'Request a new link and try again';
// Control and direction-override characters never reach the page.
const UNSHOWN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * The error a sign-in redirect returned in the address fragment (`#error=...&error_description=...`),
 * as plain text of at most 200 characters, or null when the fragment carries none. It is only read:
 * nothing from the fragment is stored or sent.
 */
function returnedSignInError(fragment: string): string | null {
  let params: URLSearchParams;
  try { params = new URLSearchParams(fragment.replace(/^#/, '')); } catch { return null; }
  if (!params.get('error') && !params.get('error_code')) return null;
  const description = (params.get('error_description') ?? '').replace(UNSHOWN, ' ').replace(/\s+/g, ' ').trim();
  if (!description) return FALLBACK_DESCRIPTION;
  const characters = Array.from(description);
  return characters.length <= DESCRIPTION_LIMIT ? description : `${characters.slice(0, DESCRIPTION_LIMIT - 1).join('').trimEnd()}…`;
}

/**
 * Landing page for Paxeer Embedded Wallet redirects (magic link and OAuth).
 * Supabase consumes the URL fragment and installs the session; this page
 * waits for the wallet record, connects wagmi to the embedded connector,
 * returns the user to where they started. An error the redirect returned, or email sign-in not
 * being set up here, ends on a page that offers wallet sign-in instead.
 */
export default function AuthCallbackPage() {
  const paxeer = usePaxeerOptional();
  const { isConnected, connector, address } = useAccount();
  const auto = useEmbeddedAutoConnect(Boolean(paxeer?.wallet));
  const [timedOut, setTimedOut] = useState(false);
  // Read once on arrival (undefined until then): the session library may clear the fragment afterwards.
  const [returnedError, setReturnedError] = useState<string | null | undefined>(undefined);
  const finished = useRef(false);
  const status = authCallbackState({ configured: Boolean(paxeer?.wallet), authenticated: Boolean(paxeer?.isAuthenticated), connected: isConnected, connectorId: connector?.id, address, walletAddress: paxeer?.publicWallet?.address, authError: paxeer?.authError ?? null, connectionError: auto.error, timedOut }, PAXEER_CONNECTOR_ID);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search);
    const error = returnedSignInError(params.toString());
    setReturnedError(error && paxeer?.wallet
      ? params.get('error_code') === 'otp_expired' || error === 'Link expired'
        ? 'Link expired. Request a new email and open the latest link.'
        : 'Sign-in was interrupted. Please try again.'
      : error);
    const timer = window.setTimeout(() => setTimedOut(true), 12_000);
    return () => window.clearTimeout(timer);
  }, [paxeer?.wallet]);

  useEffect(() => {
    if (finished.current || returnedError !== null || status !== 'ready') return;
    finished.current = true;
    const target = readReturnPath();
    window.location.replace(target);
  }, [status, returnedError]);

  const unavailable = !paxeer || !paxeer.wallet;
  const failed = status === 'failed';
  const actions = {
    action: <Button variant="primary" onClick={() => openAuthModal()}>{paxeer?.wallet ? 'Try signing in again' : 'Sign in with a wallet'}</Button>,
    secondaryAction: <Button variant="secondary" href="/">Go home</Button>,
  };

  let ending: ReactNode = null;
  if (returnedError) {
    ending = <EmptyState icon={TriangleAlert} headingLevel={1} title="Sign-in link did not work" body={returnedError} {...actions} />;
  } else if (returnedError === undefined) {
    ending = null;
  } else if (unavailable) {
    ending = <EmptyState icon={LogIn} headingLevel={1} title="Email sign-in" body="Email sign-in is not available yet. Sign in with a wallet instead" {...actions} />;
  } else if (failed) {
    ending = <EmptyState icon={TriangleAlert} headingLevel={1} title="Couldn't sign you in" body={paxeer?.authError || auto.error || "Couldn't finish signing in. Request a new link and try again."} {...actions} />;
  }

  return (
    <div className="mx-auto w-full max-w-96 px-4 py-4" role="status" aria-live="polite">
      {ending ?? (
        <div className="flex flex-col items-center gap-3 p-8 text-center" aria-busy="true">
          <Skeleton variant="block" className="size-6" />
          <h1 className="text-md font-semibold text-text">Finishing sign-in</h1>
          <p className="text-xs text-text-muted">
            {auto.connecting ? 'Connecting your wallet...' : 'Signing you in...'}
          </p>
        </div>
      )}
    </div>
  );
}
