'use client';

import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Notice } from '@/components/ui/feedback';
import { IconDisc } from '@/components/ui/identity';
import { Button } from '@/components/ui/primitives';
import { PasskeyOptIn, PinEntry, SetPinFlow } from '@/widgets/lock';
import { localizeSetupNotice, type SetupFailure } from './errors';
import type { FrameBase } from './PhraseSteps';
import { SetupFrame, STEP_BODY, STEP_TITLE } from './SetupFrame';
import { useSetupWords } from './wording';

type MessageFailure = Extract<SetupFailure, { kind: 'message' }>;

/**
 * The PIN step. Without a device lock the lock module's set-PIN flow takes a new PIN; with one the new wallet
 * takes the device PIN, entered here (6 to 12 digits). The PIN lives in this step's state only and goes with it.
 * `onPin` settles when the write is over: it rejects on a failure, so the set-PIN flow can start again.
 */
export function PinStep({
  frame,
  deviceLock,
  onPin,
  onUnlock,
  failure: givenFailure,
  busy,
}: {
  frame: FrameBase;
  deviceLock: boolean;
  onPin(pin: string): Promise<void>;
  onUnlock(): void;
  failure: MessageFailure | null;
  busy: boolean;
}) {
  const W = useSetupWords();
  const failure = localizeSetupNotice(givenFailure, W);
  const [pin, setPin] = useState('');
  const [attempt, setAttempt] = useState(0);
  // A refused PIN is entered again from empty; nothing typed outlives the step.
  useEffect(() => {
    if (givenFailure?.pin) setPin('');
  }, [givenFailure]);
  useEffect(() => () => setPin(''), []);

  const notice = failure && (
    <Notice tone="error" title={failure.title} className="mt-4">
      {failure.body}
      {failure.unlock && (
        <Button variant="text" size="compact" disabled={busy} onClick={onUnlock}>
          {W.unlockIt}
        </Button>
      )}
    </Notice>
  );
  const submit = (value: string) => {
    void onPin(value).catch(() => undefined);
  };

  if (!deviceLock) {
    return (
      <SetupFrame {...frame} view="setup-pin">
        <SetPinFlow
          key={attempt}
          presentation="bare"
          onDone={async (value) => {
            try {
              await onPin(value);
            } catch {
              setAttempt((current) => current + 1);
            }
          }}
          onCancel={frame.onBack}
        />
        {notice}
      </SetupFrame>
    );
  }

  const ready = pin.length >= 6;
  return (
    <SetupFrame
      {...frame}
      view="setup-device-pin"
      pinned={
        <Button
          disabled={!ready}
          loading={busy}
          busyLabel={W.saving}
          onClick={() => submit(pin)}
          size="block"
          data-setup-main=""
        >
          {ready ? W.continueLabel : W.devicePinNeed}
        </Button>
      }
    >
      <h1 className={STEP_TITLE}>{W.devicePinTitle}</h1>
      <p className={STEP_BODY}>{W.devicePinBody}</p>
      <div className="mt-6">
        <PinEntry
          value={pin}
          onChange={setPin}
          onComplete={submit}
          length={12}
          minLength={6}
          label={W.devicePinLabel}
          error={failure?.pin ? failure.title : null}
          busy={busy}
          busyText={W.saving}
          autoFocus
        />
      </div>
      {!failure?.pin && notice}
    </SetupFrame>
  );
}

/** The passkey offer of the lock module; the wallet is written, so there is no way back. */
export function PasskeyStep({
  frame,
  pin,
  onNext,
}: {
  frame: FrameBase;
  pin: string | null;
  onNext(): void;
}) {
  return (
    <SetupFrame {...frame} view="setup-passkey">
      <PasskeyOptIn
        presentation="bare"
        proof={pin === null ? undefined : { kind: 'pin', pin }}
        onDone={onNext}
        onSkip={onNext}
      />
    </SetupFrame>
  );
}

/** All done: the wallet is on the device. */
export function DoneStep({
  frame,
  subject,
  idleMinutes,
  onOpen,
  accountName,
}: {
  frame: FrameBase;
  subject: 'phrase' | 'key';
  idleMinutes: number;
  onOpen(): void;
  accountName?: string;
}) {
  const W = useSetupWords();
  return (
    <SetupFrame
      {...frame}
      view="setup-done"
      centred
      pinned={
        <Button onClick={onOpen} size="block" data-setup-main="">
          {W.openWallet}
        </Button>
      }
    >
      <IconDisc role="success" size={80}>
        <Check aria-hidden="true" className="size-icon-40" />
      </IconDisc>
      <h1 className={`${STEP_TITLE} mt-6`}>{W.doneTitle}</h1>
      <p className={STEP_BODY}>{accountName ? W.accountAdded(accountName) : W.doneBody}</p>
      <ul className="mt-6 flex w-full flex-col gap-3 text-start">
        {[subject === 'key' ? W.doneKey : W.donePhrase, W.doneIdle(idleMinutes)].map((line) => (
          <li key={line} className="flex items-start gap-3 text-callout text-pax-primary">
            <Check aria-hidden="true" className="mt-0.5 size-glyph shrink-0 text-pax-success" />
            {line}
          </li>
        ))}
      </ul>
    </SetupFrame>
  );
}
