'use client';

import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { IconButton, PastePill } from '@/components/ui/controls';
import { Notice } from '@/components/ui/feedback';
import { Button, TextField } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useImportKeyNameMessages } from '@/lib/locale/import-key-name-messages';
import { localizeSetupNotice, type SetupFailure } from './errors';
import { keyState } from './phraseCheck';
import type { FrameBase } from './PhraseSteps';
import { SetupFrame, STEP_BODY, STEP_TITLE } from './SetupFrame';
import { useRevealTimer } from './useRevealTimer';
import { useSetupWords } from './wording';

/**
 * Masks a text field without making it a password field (a password field invites the browser to store it).
 * Where the browser cannot mask a text field, the field is a password field that refuses autofill.
 */
function useTextMask(): boolean {
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    setSupported(typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc'));
  }, []);
  return supported;
}

/** Import, step 1: a masked key with paste and reveal controls and an optional name. */
export function ImportKey({
  frame,
  name: givenName,
  onName: givenOnName,
  nameFirst = false,
  value,
  onValue,
  onSubmit,
  failure: givenFailure,
  onUnlock,
  busy,
}: {
  frame: FrameBase;
  name?: string;
  onName?(name: string): void;
  /** Adding to an existing wallet starts with naming the new account. */
  nameFirst?: boolean;
  value: string;
  onValue(value: string): void;
  onSubmit(): void;
  failure: Extract<SetupFailure, { kind: 'message' }> | null;
  onUnlock(): void;
  busy: boolean;
}) {
  const W = useSetupWords();
  const names = useImportKeyNameMessages();
  const [draftName, setDraftName] = useState('');
  const name = givenName ?? draftName;
  const onName = givenOnName ?? setDraftName;
  const fields = useRef<HTMLDivElement>(null);
  const failure = localizeSetupNotice(givenFailure, W);
  const { revealed, reveal, hide } = useRevealTimer();
  const textMask = useTextMask();
  const [checked, setChecked] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const state = keyState(value);
  const showError = checked && state === 'invalid';

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new Error('empty');
      setPasteFailed(false);
      onValue(text);
      setChecked(true);
    } catch {
      setPasteFailed(true);
    }
  };

  const submit = () => {
    setChecked(true);
    if (keyState(value) === 'valid') onSubmit();
  };

  const nameField = (
    <TextField
      label={names.accountName}
      value={name}
      onChange={(event) => onName(event.target.value.slice(0, 32))}
      onBlur={() => onName(name.trim())}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          fields.current?.querySelector<HTMLInputElement>('[data-key-field]')?.focus();
        }
      }}
      type="text"
      maxLength={32}
      autoComplete="off"
    />
  );

  return (
    <SetupFrame
      {...frame}
      view="setup-import"
      pinned={
        <Button
          disabled={state === 'empty'}
          loading={busy}
          busyLabel={W.saving}
          onClick={submit}
          size="block"
          data-setup-main=""
        >
          {state === 'empty' ? W.importNeed : W.importAction}
        </Button>
      }
    >
      <h1 className={STEP_TITLE}>{W.importTitle}</h1>
      <p className={STEP_BODY}>{W.importBody}</p>
      <div ref={fields} className="mt-6 flex flex-col gap-4">
        {nameFirst && nameField}
        <TextField
          label={W.keyLabel}
          dir="ltr"
          value={value}
          onChange={(event) => {
            onValue(event.target.value.trim());
            setChecked(false);
          }}
          onBlur={() => setChecked(value.length > 0)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
          type={revealed || textMask ? 'text' : 'password'}
          autoComplete={textMask ? 'off' : 'new-password'}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          data-1p-ignore=""
          data-lpignore="true"
          data-key-field=""
          className={cn('font-mono', !revealed && textMask && '[-webkit-text-security:disc]')}
          error={showError ? W.keyInvalid : undefined}
          trailing={
            <span className="flex items-center">
              {!value && <PastePill onPaste={paste}>{W.paste}</PastePill>}
              <IconButton
                label={revealed ? W.hideKey : W.showKey}
                onClick={revealed ? hide : reveal}
              >
                {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </IconButton>
            </span>
          }
        />
        {!nameFirst && nameField}
      </div>
      {pasteFailed && <p className="mt-2 text-footnote text-pax-secondary">{W.pasteFailed}</p>}
      {failure && (
        <Notice
          tone="error"
          title={failure.title}
          className="mt-4"
          action={failure.unlock ? { label: W.unlockIt, onClick: onUnlock } : undefined}
        >
          {failure.body}
        </Notice>
      )}
    </SetupFrame>
  );
}
