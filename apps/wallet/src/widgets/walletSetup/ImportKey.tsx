'use client';

import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { IconButton, PastePill } from '@/components/ui/controls';
import { Notice } from '@/components/ui/feedback';
import { Button, TextField } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { SetupFailure } from './errors';
import { keyState } from './phraseCheck';
import type { FrameBase } from './PhraseSteps';
import { SetupFrame, STEP_BODY, STEP_TITLE } from './SetupFrame';
import { useRevealTimer } from './useRevealTimer';
import { WORDING as W } from './wording';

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

/** Import, step 1: one masked key field with paste and a reveal control. */
export function ImportKey({
  frame,
  value,
  onValue,
  onSubmit,
  failure,
  onUnlock,
  busy,
}: {
  frame: FrameBase;
  value: string;
  onValue(value: string): void;
  onSubmit(): void;
  failure: Extract<SetupFailure, { kind: 'message' }> | null;
  onUnlock(): void;
  busy: boolean;
}) {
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

  return (
    <SetupFrame
      {...frame}
      view="setup-import"
      pinned={
        <Button disabled={state === 'empty'} loading={busy} busyLabel={W.saving} onClick={submit} size="block" data-setup-main="">
          {state === 'empty' ? W.importNeed : W.importAction}
        </Button>
      }
    >
      <h1 className={STEP_TITLE}>{W.importTitle}</h1>
      <p className={STEP_BODY}>{W.importBody}</p>
      <div className="mt-6">
        <TextField
          label={W.keyLabel}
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
              <IconButton label={revealed ? W.hideKey : W.showKey} onClick={revealed ? hide : reveal}>
                {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </IconButton>
            </span>
          }
        />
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
