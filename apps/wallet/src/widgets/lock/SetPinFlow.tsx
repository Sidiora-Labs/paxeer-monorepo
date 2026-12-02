'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconButton } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { PinEntry } from './PinEntry';
import { NEW_PIN_LENGTH } from './pin-input';
import { SET_PIN_START, setPinStep, type SetPinError } from './set-pin';
import { LOCK_WORDS } from './wording';

const W = LOCK_WORDS.setPin;

const ERROR_TEXT: Record<Exclude<SetPinError, null>, string> = {
  rule: W.rule,
  mismatch: W.mismatch,
  failed: W.failed,
};

/**
 * Set PIN: enter six digits, confirm them, then `onDone(pin)` once. A PIN the PIN module refuses (a repeated
 * digit, a run) and a confirmation that differs restart at the enter step with a line; a failing `onDone`
 * returns to the enter step with "nothing was changed". The PIN is held only in this component's state.
 * `page`: a page of its own (title, sub, field, keypad at the foot; on the desktop a card of 420);
 * `bare`: the same content for a host's own frame (a dialog, a pane).
 */
export function SetPinFlow(p: {
  onDone(pin: string): void | Promise<void>;
  onCancel?(): void;
  presentation?: 'page' | 'bare';
}): JSX.Element {
  const { onDone, onCancel, presentation = 'page' } = p;
  const [state, dispatch] = useReducer(setPinStep, SET_PIN_START);
  const [value, setValue] = useState('');
  const pending = useRef('');
  const root = useRef<HTMLElement>(null);
  const live = useRef(true);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  // Each sub-step starts empty; the entry of the new step takes focus (its name says the step).
  useEffect(() => {
    if (state.step !== 'saving') setValue('');
  }, [state.step]);

  useEffect(() => {
    if (state.step !== 'saving') return;
    let cancelled = false;
    const pin = pending.current;
    pending.current = '';
    void (async () => {
      try {
        await done.current(pin);
      } catch {
        if (cancelled || !live.current) return;
        dispatch({ type: 'failed' });
      } finally {
        if (live.current) setValue('');
      }
    })();
    return () => {
      cancelled = true;
    };
    // The PIN is read once when the step turns to saving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.step]);

  const confirming = state.step === 'confirm';
  const saving = state.step === 'saving';
  const error = state.error ? ERROR_TEXT[state.error] : null;
  const back = confirming ? () => dispatch({ type: 'back' }) : onCancel;
  const page = presentation === 'page';
  const Heading = page ? 'h1' : 'h2';

  useEffect(() => {
    if (page || !confirming) return;
    const frame = root.current?.closest('[data-setup-host]');
    if (!frame) return;
    const onBack = (event: Event) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (!button || root.current?.contains(button) || button.closest('[data-slot="setup-card"]'))
        return;
      if (button.getAttribute('aria-label') !== W.back && button.textContent?.trim() !== W.back)
        return;
      event.preventDefault();
      event.stopPropagation();
      setValue('');
      dispatch({ type: 'back' });
    };
    frame.addEventListener('click', onBack, true);
    return () => frame.removeEventListener('click', onBack, true);
  }, [confirming, page]);

  return (
    <section
      ref={root}
      data-view="set-pin"
      data-step={state.step}
      aria-labelledby="set-pin-title"
      className={cn(
        'flex w-full flex-1 flex-col',
        page &&
          'min-h-dvh bg-pax-page px-gutter pb-[max(var(--space-4),var(--safe-area-bottom))] pt-[var(--safe-area-top)] desktop:mx-auto desktop:min-h-0 desktop:max-w-form-narrow desktop:bg-transparent desktop:px-0 desktop:pt-form-top'
      )}
    >
      {page && (
        <div className="flex h-header items-center">
          {back && (
            <IconButton label={W.back} onClick={back} disabled={saving}>
              <ChevronLeft aria-hidden="true" />
            </IconButton>
          )}
        </div>
      )}
      <div
        className={cn(
          'flex flex-1 flex-col',
          page && 'pt-6 desktop:flex-none desktop:rounded-card desktop:bg-pax-card desktop:p-6'
        )}
      >
        <Heading
          id="set-pin-title"
          aria-live="polite"
          className={cn('text-pax-strong', page ? TYPE.title2 : TYPE.title, 'text-center')}
        >
          {confirming ? W.confirmTitle : W.createTitle}
        </Heading>
        <p className={cn('mt-2 text-center text-pax-secondary', TYPE.callout)}>
          {confirming ? W.confirmSub : W.sub}
        </p>
        <PinEntry
          key={state.step === 'saving' ? 'confirm' : state.step}
          className="mt-8 flex-1 desktop:flex-none"
          value={value}
          onChange={(next) => {
            setValue(next);
            if (state.error) dispatch({ type: 'typing' });
          }}
          onComplete={(pin) => {
            const next = setPinStep(state, { type: 'entered', pin });
            pending.current = next.step === 'saving' ? pin : '';
            if (next.step !== 'saving') setValue('');
            dispatch({ type: 'entered', pin });
          }}
          length={NEW_PIN_LENGTH}
          label={confirming ? W.confirmTitle : W.createTitle}
          error={error}
          busy={saving}
          busyText={W.saving}
          autoFocus
        />
      </div>
    </section>
  );
}
