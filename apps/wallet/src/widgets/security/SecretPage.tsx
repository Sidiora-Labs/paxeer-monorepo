'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, EyeOff } from 'lucide-react';
import { Button, Notice, PhraseGrid, RevealCover } from '@/components/ui';
import { cn } from '@/lib/cn';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useSecurityDeps } from './deps';
import { reportFailure } from './errors';
import { SecurityColumn } from './parts';
import { withProof } from './proof-retry';
import { REVEAL_MS, useSecretReveal } from './useSecretReveal';
import { useSecurityWording } from './wording';
import { COPY_FEEDBACK_MS } from '@/theme/motion';
import { useLocale } from '@/providers/LocaleProvider';
import { DERIVED_KEY_EXPORT_MESSAGES } from '@/lib/locale/derived-key-export-messages';

export type SecretKind = 'phrase' | 'key';

/** Cover shapes: the page never holds the secret before Reveal, so the cover hides stand-ins. */
const COVER_WORDS: readonly string[] = Array.from({ length: 12 }, () => '••••••');
const COVER_KEY = '•'.repeat(66);

let clipboardClear: ReturnType<typeof setTimeout> | null = null;

/** After the user's own copy: clears the clipboard after `REVEAL_MS` where the browser allows it. */
export function scheduleClipboardClear(ms: number = REVEAL_MS): void {
  if (clipboardClear !== null) clearTimeout(clipboardClear);
  clipboardClear = setTimeout(() => {
    clipboardClear = null;
    try {
      void navigator.clipboard?.writeText('').catch(() => undefined);
    } catch {
      // The browser refuses a write without a gesture: nothing more can be done.
    }
  }, ms);
}

export function useSecretCopyFeedback(revealed: boolean) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reset = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setCopied(false);
  }, []);
  useEffect(() => {
    if (!revealed) reset();
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [revealed, reset]);
  const markCopied = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    setCopied(true);
    timer.current = setTimeout(reset, COPY_FEEDBACK_MS);
  };
  return { copied, markCopied };
}

/**
 * Show recovery phrase / Show private key. Opens covered and holds no secret; Reveal asks the proof, then
 * reads the secret through the provider's view callback into component state. It hides again on Hide, on
 * leave, on blur, when the page turns hidden and after 60 s. Copy happens only on the user's control.
 */
export function SecretPage({ kind }: { kind: SecretKind }) {
  const W = useSecurityWording();
  const { wallet, proof, shell } = useSecurityDeps();
  const secret = useSecretReveal<readonly string[]>();
  const { locale } = useLocale();
  const messages = DERIVED_KEY_EXPORT_MESSAGES[locale];
  const { copied, markCopied } = useSecretCopyFeedback(secret.revealed);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const running = useRef(false);
  const desktop = shell.interface === 'desktop';
  const name = kind === 'phrase' ? 'security/recovery-phrase' : 'security/private-key';
  const walletMissing = !(wallet.mode === 'local' && wallet.hasLocalWallet);
  const kindMissing =
    missing || (kind === 'phrase' ? wallet.localState.kind === 'single-key' : false);

  const reveal = async () => {
    if (running.current || secret.revealed) return;
    running.current = true;
    const release = shell.hold('security-reveal');
    try {
      const result = await withProof(
        proof,
        kind === 'phrase' ? 'reveal-phrase' : 'reveal-key',
        (given) => {
          setBusy(true);
          return kind === 'phrase'
            ? wallet.showLocalPhrase(given, (phrase) => phrase.trim().split(/\s+/))
            : wallet.showLocalKey(given, (key) => [key]);
        }
      );
      if (result.done) secret.reveal(result.value);
    } catch (error) {
      const state = reportFailure(shell, error, shell.pop, W);
      if (state === 'phrase-unavailable' || state === 'key-unavailable' || state === 'unavailable')
        setMissing(true);
    } finally {
      setBusy(false);
      release();
      running.current = false;
    }
  };

  const copy = async () => {
    const value = secret.value;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(kind === 'phrase' ? value.join(' ') : (value[0] ?? ''));
    } catch {
      shell.toast({ title: W.failed, variant: 'destructive' });
      return;
    }
    scheduleClipboardClear();
    markCopied();
    shell.toast({ title: W.toastCopiedSecret, description: W.toastCopiedSecretSub });
  };

  if (walletMissing || kindMissing) {
    return (
      <SecurityColumn name={name}>
        <Notice tone="info" data-security-state="unavailable">
          {walletMissing ? W.noWallet : kind === 'phrase' ? W.phraseUnavailable : W.keyUnavailable}
        </Notice>
      </SecurityColumn>
    );
  }

  const done = (
    <Button
      variant={desktop ? 'secondary' : 'primary'}
      size={desktop ? 'inline' : 'block'}
      onClick={() => shell.pop()}
    >
      {W.done}
    </Button>
  );

  return (
    <SecurityColumn name={name} pinnedPad={!desktop}>
      <Notice tone="warning" title={W.neverShareTitle} data-security-warning="">
        {W.neverShare}
      </Notice>
      <div
        className={cn('flex flex-col gap-3', desktop && 'max-w-prose')}
        data-secret-state={secret.revealed ? 'revealed' : 'covered'}
      >
        <RevealCover
          revealed={secret.revealed}
          onReveal={() => void reveal()}
          label={kind === 'phrase' ? W.revealPhrase : W.revealKey}
          className={cn(busy && 'pointer-events-none')}
          placeholder={
            kind === 'phrase' ? (
              <PhraseGrid
                words={COVER_WORDS}
                readOnly
                wordLabel={W.word}
                className="desktop:grid-cols-3"
              />
            ) : (
              <p className="break-all rounded-14 bg-pax-card p-gutter font-mono text-callout text-pax-primary">
                {COVER_KEY}
              </p>
            )
          }
        >
          {kind === 'phrase' ? (
            <PhraseGrid
              words={secret.value ?? []}
              readOnly
              wordLabel={W.word}
              className="desktop:grid-cols-3"
            />
          ) : (
            <p className="break-all rounded-14 bg-pax-card p-gutter font-mono text-callout text-pax-primary">
              {secret.value?.[0] ?? ''}
            </p>
          )}
        </RevealCover>
        <p className="text-footnote text-pax-secondary">{W.hideAgain}</p>
        {secret.revealed ? (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="inline"
              leading={copied ? <Check /> : <Copy />}
              onClick={() => void copy()}
            >
              {copied ? messages.copied : W.copy}
            </Button>
            <Button variant="text" size="inline" leading={<EyeOff />} onClick={secret.hide}>
              {W.hide}
            </Button>
          </div>
        ) : null}
        <span role="status" aria-live="polite" className="sr-only">
          {copied ? messages.copied : ''}
        </span>
      </div>
      {desktop ? (
        <div className="flex justify-end">{done}</div>
      ) : (
        <ShellPinnedActions>{done}</ShellPinnedActions>
      )}
    </SecurityColumn>
  );
}
