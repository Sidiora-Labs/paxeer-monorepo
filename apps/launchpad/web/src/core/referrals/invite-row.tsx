'use client';

import { shortAddress } from '@/utils/format';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pnlApiUrl } from '@/core/sdk-config';
import { useAuthModal } from '@/shell/auth-modal-store';
import { Button, KeyValueRow } from '@/ui/primitives';
import { AccountApiError, accountRequest, type AccountSession } from '@/widgets/profile/account-transport';
import { type Arrival, forgetArrival } from './arrival';

export interface ReferralBinding {
  binding?: { attribution: string; referrer: string } | null;
}

function refusal(error: unknown) {
  switch (error instanceof AccountApiError && error.code) {
    case 'SELF_INVITE': return 'You can’t accept your own invite.';
    case 'INVITE_EXPIRED': return 'This invite has expired.';
    case 'ALREADY_BOUND': return 'This wallet already has a fixed referral status.';
    case 'ALREADY_TRADED': return 'This wallet has already traded.';
    default: return 'Couldn’t accept this invite. Try again.';
  }
}

export function InvitedBy({ binding }: ReferralBinding) {
  if (binding?.attribution !== 'referred' || !/^0x[\da-f]{40}$/i.test(binding.referrer)) return null;
  const address = binding.referrer;
  return <dl><KeyValueRow label="Invited by" value={
    <bdi dir="ltr" className="whitespace-nowrap">{shortAddress(address)}</bdi>
  } /></dl>;
}

interface Props {
  arrival: Arrival;
  session: AccountSession | null;
  refresh: () => Promise<unknown>;
}

// Connecting a wallet can remount the private page while the sheet stays open.
// Keep only the selected receipt in memory, never a persisted consent flag.
const reason = 'Sign in to accept your invite';
let pending: string | undefined;

export function InviteRow({ arrival, session, refresh }: Props) {
  const modal = useAuthModal();
  const [waiting, setWaiting] = useState(() =>
    pending === arrival.arrivalId && modal.open && modal.reason === reason);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ session: AccountSession; text: string }>();
  const submitting = useRef(false);
  const request = useRef<string | undefined>(undefined);

  const accept = useCallback(async (scope: AccountSession) => {
    if (submitting.current || scope.signal.aborted) return;
    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    try {
      request.current ??= crypto.randomUUID();
      await accountRequest(pnlApiUrl('/v2/me/referrals:bind'), {
        method: 'POST', headers: { 'Idempotency-Key': request.current },
        body: JSON.stringify({ arrivalId: arrival.arrivalId, consent: true }),
      }, scope);
      try { await refresh(); }
      finally { forgetArrival(arrival.arrivalId); }
    } catch (error) {
      if (!scope.signal.aborted) setFailure({ session: scope, text: refusal(error) });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [arrival.arrivalId, refresh]);

  // Continue only the explicit action that opened this sheet. Closing it
  // without a session must never authorize a subsequent sign-in.
  useEffect(() => {
    if (!waiting) return;
    if (modal.open && modal.reason === reason && !session) return;
    setWaiting(false);
    if (pending !== arrival.arrivalId) return;
    pending = undefined;
    if (session && (!modal.open || modal.reason === reason)) void accept(session);
  }, [arrival.arrivalId, waiting, session, modal.open, modal.reason, accept]);

  function choose() {
    if (session) void accept(session);
    else {
      setWaiting(true);
      pending = arrival.arrivalId;
      modal.openModal(reason);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <dl><KeyValueRow label="Invite from" value={<bdi dir="ltr" className="whitespace-nowrap">{arrival.inviter}</bdi>} /></dl>
      <p className="text-text-muted">Accepting links this wallet to your inviter permanently so they can earn rewards when you trade.</p>
      {failure && failure.session === session && <p role="alert" className="text-danger">{failure.text}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" className="min-h-touch-target-min" disabled={busy || waiting} onClick={choose}>
          {busy ? 'Accepting…' : 'Accept invite'}
        </Button>
        <Button variant="ghost" size="sm" className="min-h-touch-target-min" disabled={busy || waiting}
          onClick={() => forgetArrival(arrival.arrivalId)}>No thanks</Button>
      </div>
    </div>
  );
}
