'use client';

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FrameContext, ShellCoreContext } from '@/widgets/shell/context';
import { Button, Notice } from '@/components/ui';
import { describeFailure, existsNotice, localizeSetupNotice, type SetupFailure } from './errors';
import { DoneStep, PasskeyStep, PinStep } from './FinishSteps';
import { holdSetup } from './hold';
import { ImportKey } from './ImportKey';
import {
  canGoBack,
  currentStep,
  indicator,
  reduce,
  startMachine,
  withPasskey,
  type MachineEvent,
  type MachineState,
} from './machine';
import { PhraseConfirm, PhraseShown, type FrameBase } from './PhraseSteps';
import { DiscardPrompt, ReplacePrompt, type ReplaceSubject } from './Prompts';
import { passkeySupported, useSetupProvider } from './provider';
import { RestoreEntry } from './RestoreEntry';
import type { SetupFlow, SetupHost } from './types';
import { useSetupWords } from './wording';

type MessageFailure = Extract<SetupFailure, { kind: 'message' }>;

/** The replace path in progress: the PIN waits in this ref for the time of the prompt only. */
interface ReplaceAsk {
  readonly stage: 'replace' | 'loss';
  readonly beforeEntry?: boolean;
}

/**
 * One setup flow (create, restore or import) from its first step to "All done".
 * Secrets (phrase, key, PIN) live in this component's state for the time of the flow and are dropped once the
 * wallet is written, on leaving, and on unmount. Nothing is put in a URL, history state, storage or a log.
 */
export function WalletSetup({
  flow,
  host,
  onDone,
  onCancel,
  replace = false,
}: {
  flow: SetupFlow;
  host: SetupHost;
  onDone(): void;
  onCancel(): void;
  /** The flow replaces the wallet on this device: the replace confirmation comes before the write. */
  replace?: boolean;
}): JSX.Element | null {
  const W = useSetupWords();
  const EXISTS_NOTICE = existsNotice(W);
  const provider = useSetupProvider();
  const shell = useContext(ShellCoreContext);
  const shellFrame = useContext(FrameContext);
  const [machine, setMachine] = useState<MachineState>(() =>
    startMachine(flow, { passkey: false, add: provider.hasLocalWallet && !replace })
  );
  const send = useCallback(
    (event: MachineEvent) => setMachine((state) => reduce(state, event)),
    []
  );

  // Secrets of the flow.
  const [count, setCount] = useState<12 | 24>(12);
  const [phrase, setPhrase] = useState<string[] | null>(null);
  const [wroteDown, setWroteDown] = useState(false);
  const [restoreWords, setRestoreWords] = useState<string[]>(() =>
    Array.from({ length: 12 }, () => '')
  );
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const pinRef = useRef<string | null>(null);

  const [failure, setFailure] = useState<MessageFailure | null>(null);
  const [writing, setWriting] = useState(false);
  const writingRef = useRef(false);
  const [existingId, setExistingId] = useState<string | null>(null);
  const [addedName, setAddedName] = useState<string | undefined>();
  const [ask, setAsk] = useState<ReplaceAsk | null>(() =>
    replace ? { stage: 'replace', beforeEntry: true } : null
  );
  const confirmed = useRef({ replace: false, loss: false });

  /** The settle of the set-PIN flow's pending `onDone` (it shows its saving state until then). */
  const pending = useRef<{ resolve(): void; reject(cause: Error): void } | null>(null);
  const settle = (ok: boolean) => {
    const waiting = pending.current;
    pending.current = null;
    if (ok) waiting?.resolve();
    else waiting?.reject(new Error('not written'));
  };

  /** Drops what was entered (the PIN stays for the passkey step, which needs its proof). */
  const dropEntries = useCallback(() => {
    setPhrase(null);
    setRestoreWords(Array.from({ length: 12 }, () => ''));
    setKey('');
    setName('');
    setWroteDown(false);
  }, []);
  const drop = useCallback(() => {
    pinRef.current = null;
    dropEntries();
  }, [dropEntries]);

  // The hosting screen stays while the flow runs; the shell holds its sheet and its reload watch.
  const ended = machine.exit !== null;
  useEffect(() => (ended ? undefined : holdSetup(host)), [host, ended]);
  // Keyed on the stable `hold` callback: the context value itself changes with every hold.
  const shellHold = shell?.hold;
  const sheetId = shellFrame?.sheetId;
  // A sheet uses its dirty guard so Close can offer to discard the input.
  useEffect(
    () => (!ended && !sheetId && shellHold ? shellHold('setup') : undefined),
    [shellHold, sheetId, ended]
  );
  // Nothing entered survives the flow.
  useEffect(
    () => () => {
      pinRef.current = null;
    },
    []
  );

  useEffect(() => {
    let live = true;
    void passkeySupported().then((supported) => {
      if (live) setMachine((state) => withPasskey(state, supported));
    });
    return () => {
      live = false;
    };
  }, []);

  // Create: draw a phrase of the chosen length.
  const newPhrase = provider.newPhrase;
  useEffect(() => {
    if (flow !== 'create' || machine.written || ended || ask?.beforeEntry) return;
    let live = true;
    setPhrase(null);
    setWroteDown(false);
    setFailure(null);
    newPhrase(count).then(
      (drawn) => {
        if (live) setPhrase(drawn.split(' '));
      },
      (cause: unknown) => {
        if (!live) return;
        const described = describeFailure(cause, 'phrase', W);
        setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
      }
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, count, newPhrase, ask?.beforeEntry, ended]);

  // The flow ends through the host.
  const deliveredExit = useRef(false);
  useEffect(() => {
    if (machine.exit === null || deliveredExit.current) return;
    deliveredExit.current = true;
    drop();
    if (machine.exit === 'done') onDone();
    else onCancel();
  }, [machine.exit, drop, onDone, onCancel]);

  const step = currentStep(machine);
  // The PIN goes once the passkey step is behind (or was never there).
  useEffect(() => {
    if (step === 'done') pinRef.current = null;
  }, [step]);
  const subject: ReplaceSubject =
    flow === 'create' ? 'create' : flow === 'import' ? 'key' : 'phrase';

  const dirty =
    !machine.written &&
    (flow === 'create'
      ? machine.index > 0 || wroteDown
      : flow === 'restore'
        ? restoreWords.some((word) => word.trim().length > 0)
        : key.length > 0 || name.trim().length > 0);

  // Inside the shell's window layer (desktop), its Close control and Escape leave through the flow: with something
  // entered they open the discard prompt instead of closing the layer at once.
  const root = useRef<HTMLDivElement>(null);
  const [embedded, setEmbedded] = useState(false);
  useLayoutEffect(() => {
    setEmbedded(Boolean(root.current?.closest('[data-part="lock-layer"]')));
  }, []);
  const setDirtyFor = shell?.setDirtyFor;
  useEffect(() => {
    if (host !== 'shell' || !sheetId || !setDirtyFor) return;
    setDirtyFor(sheetId, dirty && !ended);
    return () => setDirtyFor(sheetId, false);
  }, [host, sheetId, setDirtyFor, dirty, ended]);
  const guard = useRef({ dirty, prompt: false });
  guard.current = { dirty, prompt: machine.prompt !== null || ask !== null };
  useEffect(() => {
    if (host !== 'shell') return;
    if (ended) return;
    const layer = root.current?.closest<HTMLElement>('[data-window-layer]');
    const contains = (target: Node) =>
      Boolean(
        layer?.contains(target) ||
        root.current?.contains(target) ||
        (target instanceof Element && target.closest('[data-setup-layer]'))
      );
    const held = () => guard.current.dirty && !guard.current.prompt;
    const onClick = (event: MouseEvent) => {
      const close =
        event.target instanceof Element ? event.target.closest('[data-window-close]') : null;
      if (!close || !layer?.contains(close) || !held()) return;
      event.preventDefault();
      event.stopPropagation();
      send({ type: 'cancel', dirty: true });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || guard.current.prompt) return;
      if (!guard.current.dirty && layer) return;
      const target = event.target instanceof Node ? event.target : null;
      if (target !== null && target !== document.body && !contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      send({ type: 'cancel', dirty: guard.current.dirty });
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [host, send, ended]);

  const entryStep = flow === 'create' ? (machine.add ? 'confirm' : 'pin') : 'entry';
  const goTo = (target: typeof step) =>
    setMachine((state) => ({ ...state, index: Math.max(0, state.steps.indexOf(target)) }));

  /** Writes the wallet with the confirmations given so far. */
  const write = async () => {
    const pin = machine.add ? undefined : pinRef.current;
    if (pin === null || writingRef.current) return;
    const { replace: replaceOk, loss } = confirmed.current;
    writingRef.current = true;
    setWriting(true);
    setFailure(null);
    setExistingId(null);
    try {
      const account =
        flow === 'create'
          ? await provider.create((phrase ?? []).join(' '), pin, replace && replaceOk, loss)
          : flow === 'restore'
            ? await provider.restore(
                restoreWords.join(' ').trim().toLowerCase(),
                pin,
                replace && replaceOk,
                loss
              )
            : await provider.importKey(key, pin, replace && replaceOk, loss, name);
      setAddedName(account.name);
      setAsk(null);
      dropEntries();
      send({ type: 'written' });
      settle(true);
    } catch (cause) {
      const described = describeFailure(cause, flow === 'import' ? 'key' : 'phrase', W);
      if (described.kind === 'account-exists') {
        setExistingId(described.accountId);
        pinRef.current = null;
        settle(false);
        goTo(entryStep);
      } else if (described.kind === 'exists' && replace) {
        setAsk({ stage: 'replace' });
      } else if (described.kind === 'loss' && replace) {
        setAsk({ stage: 'loss' });
      } else {
        setAsk(null);
        pinRef.current = null;
        confirmed.current = { replace: false, loss: false };
        setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
        settle(false);
        // A refused phrase or key is fixed where it was entered.
        if (described.kind !== 'message' || !described.pin) goTo(entryStep);
      }
    } finally {
      setWriting(false);
      writingRef.current = false;
    }
  };

  const onPin = (pin: string): Promise<void> => {
    pinRef.current = pin;
    settle(false);
    const done = new Promise<void>((resolve, reject) => {
      pending.current = { resolve, reject };
    });
    if (replace && !confirmed.current.replace) setAsk({ stage: 'replace' });
    else void write();
    return done;
  };

  const confirmAsk = () => {
    if (!ask) return;
    if (ask.stage === 'replace') confirmed.current.replace = true;
    else confirmed.current.loss = true;
    if (ask.beforeEntry) setAsk(null);
    else void write();
  };

  const cancelAsk = () => {
    setAsk(null);
    pinRef.current = null;
    confirmed.current = { replace: false, loss: false };
    settle(false);
    send({ type: 'cancel', dirty: false });
  };

  const unlockExisting = () => {
    if (writing) return;
    setWriting(true);
    void provider.unlockExisting().then(
      () => send({ type: 'open-existing' }),
      (cause: unknown) => {
        const described = describeFailure(cause, flow === 'import' ? 'key' : 'phrase', W);
        setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
        setWriting(false);
      }
    );
  };

  const switchExisting = async () => {
    if (!existingId || writingRef.current) return;
    writingRef.current = true;
    setWriting(true);
    try {
      await provider.switchAccount(existingId);
      send({ type: 'open-existing' });
    } catch (cause) {
      const described = describeFailure(cause, flow === 'import' ? 'key' : 'phrase', W);
      setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
    } finally {
      writingRef.current = false;
      setWriting(false);
    }
  };
  const submitEntry = () => {
    if (machine.add) void write();
    else send({ type: 'forward' });
  };

  const shown = indicator(machine);
  const notice = localizeSetupNotice(failure, W);
  const frame: FrameBase = {
    host,
    embedded,
    onBack: canGoBack(machine) && !writing ? () => send({ type: 'back', dirty }) : undefined,
    closes: host === 'shell' && machine.index === 0,
    steps: shown ?? undefined,
    notice: (
      <>
        {step === 'confirm' && notice && (
          <Notice
            tone="error"
            title={notice.title}
            action={notice.unlock ? { label: W.unlockIt, onClick: unlockExisting } : undefined}
          >
            {notice.body}
          </Notice>
        )}
        {existingId && (
          <Notice tone="info" title={W.accountExists} className="mt-4">
            <Button variant="text" loading={writing} onClick={() => void switchExisting()}>
              {W.switchToAccount}
            </Button>
          </Notice>
        )}
      </>
    ),
  };

  if (ended) return null;

  let body: JSX.Element | null = null;
  if (!ask?.beforeEntry) {
    switch (step) {
      case 'phrase':
        body = (
          <PhraseShown
            frame={frame}
            words={phrase}
            count={count}
            onCount={setCount}
            wroteDown={wroteDown}
            onWroteDown={setWroteDown}
            onContinue={() => send({ type: 'forward' })}
            failure={failure}
            onUnlock={unlockExisting}
          />
        );
        break;
      case 'confirm':
        body = (
          <PhraseConfirm
            frame={frame}
            words={phrase}
            onConfirmed={submitEntry}
            onRestart={() => send({ type: 'restart-create' })}
            busy={writing}
          />
        );
        break;
      case 'entry':
        body =
          flow === 'import' ? (
            <ImportKey
              frame={frame}
              name={name}
              onName={setName}
              nameFirst={machine.add}
              value={key}
              onValue={(value) => {
                setKey(value);
                setFailure(null);
                setExistingId(null);
              }}
              onSubmit={submitEntry}
              failure={failure}
              onUnlock={unlockExisting}
              busy={writing}
            />
          ) : (
            <RestoreEntry
              frame={frame}
              count={count}
              words={restoreWords}
              onCount={setCount}
              onWords={(words) => {
                setRestoreWords(words);
                setFailure(null);
                setExistingId(null);
              }}
              onSubmit={submitEntry}
              failure={failure}
              onUnlock={unlockExisting}
              busy={writing}
            />
          );
        break;
      case 'pin':
        body = (
          <PinStep
            frame={frame}
            deviceLock={provider.deviceLock}
            onPin={onPin}
            onUnlock={unlockExisting}
            failure={failure && (failure.pin || flow === 'create') ? failure : null}
            busy={writing}
          />
        );
        break;
      case 'passkey':
        body = (
          <PasskeyStep
            frame={frame}
            pin={pinRef.current}
            onNext={() => {
              pinRef.current = null;
              send({ type: 'forward' });
            }}
          />
        );
        break;
      case 'done':
        body = (
          <DoneStep
            frame={frame}
            subject={flow === 'import' ? 'key' : 'phrase'}
            idleMinutes={provider.idleMinutes}
            accountName={machine.add || flow === 'import' ? addedName : undefined}
            onOpen={() => send({ type: 'forward' })}
          />
        );
        break;
    }
  }

  return (
    <div ref={root} data-wallet-setup={flow} data-setup-step={step} className="contents">
      {body}
      <DiscardPrompt
        open={machine.prompt === 'discard'}
        onDiscard={() => send({ type: 'discard' })}
        onKeep={() => send({ type: 'keep' })}
      />
      <ReplacePrompt
        open={ask !== null}
        stage={ask?.stage ?? 'replace'}
        subject={subject}
        busy={writing}
        onConfirm={confirmAsk}
        onCancel={cancelAsk}
        onUnlock={unlockExisting}
      />
    </div>
  );
}
