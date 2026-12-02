'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Notice, TextField } from '@/components/ui';
import { useWallet } from '@/wallet/WalletProvider';
import { isSignInMethodEnabled } from '@/wallet/sign-in-methods';
import { useShell } from '@/widgets/shell/useShell';
import { W } from './wording';
import type { ShellApi } from '@/widgets/shell/context';

export function completeAccountSignIn(
  shell: Pick<ShellApi, 'setDirty' | 'closeSheet' | 'toast'>
): void {
  shell.setDirty(false);
  shell.closeSheet({ all: true });
  shell.toast({ title: W.signedIn });
}

export function AccountSignIn({
  onDone,
  onDirtyChange,
}: {
  onDone(): void;
  onDirtyChange?(dirty: boolean): void;
}) {
  const wallet = useWallet();
  const { hold, setDirty } = useShell();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const dirty = Boolean(email || code);
  useEffect(() => {
    setDirty(dirty);
    onDirtyChange?.(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty, onDirtyChange]);
  useEffect(() => hold('account-sign-in'), [hold]);
  const emailValid = /^\S+@\S+\.\S+$/.test(email.trim());
  const codeValid = /^\d{6,10}$/.test(code.trim());
  const submit = async () => {
    if (running.current || wallet.busy || (!sent && !emailValid) || (sent && !codeValid)) return;
    running.current = true;
    setPending(true);
    setError('');
    try {
      if (sent) {
        await wallet.verifyEmailCode(email.trim(), code.trim());
        setDirty(false);
        onDone();
      } else {
        await wallet.sendEmailCode(email.trim());
        setSent(true);
      }
    } catch {
      setError(sent ? W.codeRejected : W.signInFailed);
    } finally {
      running.current = false;
      setPending(false);
    }
  };
  if (!wallet.embeddedAvailable || !isSignInMethodEnabled('email'))
    return <Notice tone="info">{W.signInUnavailable}</Notice>;
  return (
    <form
      data-account-sign-in=""
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {sent ? (
        <>
          <p className="break-words text-subhead text-pax-secondary">
            {W.codeSent} <span className="block">{email}</span>
          </p>
          <TextField
            id="account-signin-code"
            label={W.code}
            value={code}
            autoComplete="one-time-code"
            inputMode="numeric"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'account-signin-error' : undefined}
            readOnly={pending}
            autoFocus
            onChange={(event) => setCode(event.target.value)}
          />
        </>
      ) : (
        <TextField
          id="account-signin-email"
          label={W.email}
          type="email"
          value={email}
          autoComplete="email"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'account-signin-error' : undefined}
          readOnly={pending}
          onChange={(event) => setEmail(event.target.value)}
        />
      )}
      <p
        id="account-signin-error"
        role={error ? 'alert' : undefined}
        className="text-footnote text-pax-danger"
      >
        {error}
      </p>
      {!pending && (sent ? !codeValid : !emailValid) ? (
        <p id="account-signin-needed" className="text-footnote text-pax-secondary">
          {sent ? W.needCode : W.invalidEmail}
        </p>
      ) : null}
      <Button
        type="submit"
        size="block"
        aria-describedby={
          !pending && (sent ? !codeValid : !emailValid) ? 'account-signin-needed' : undefined
        }
        disabled={wallet.busy || (sent ? !codeValid : !emailValid)}
        loading={pending}
        busyLabel={sent ? W.verifying : W.sending}
      >
        {sent ? W.verify : W.sendCode}
      </Button>
      {sent ? (
        <Button
          variant="text"
          disabled={pending}
          onClick={() => {
            setSent(false);
            setCode('');
            setError('');
          }}
        >
          {W.differentEmail}
        </Button>
      ) : null}
    </form>
  );
}
