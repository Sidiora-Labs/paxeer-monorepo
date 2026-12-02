'use client';

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ShellCoreContext } from '@/widgets/shell/context';
import { describeFailure, EXISTS_NOTICE, type SetupFailure } from './errors';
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

type MessageFailure = Extract<SetupFailure, { kind: 'message' }>;

/** The replace path in progress: the PIN waits in this ref for the time of the prompt only. */
interface ReplaceAsk {
  readonly stage: 'replace' | 'loss';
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
}): JSX.Element {
  const provider = useSetupProvider();
  const shell = useContext(ShellCoreContext);
  const [machine, setMachine] = useState<MachineState>(() => startMachine(flow, { passkey: false }));
  const send = useCallback((event: MachineEvent) => setMachine((state) => reduce(state, event)), []);

  // Secrets of the flow.
  const [count, setCount] = useState<12 | 24>(12);
  const [phrase, setPhrase] = useState<string[] | null>(null);
  const [wroteDown, setWroteDown] = useState(false);
  const [restoreWords, setRestoreWords] = useState<string[]>(() => Array.from({ length: 12 }, () => ''));
  const [key, setKey] = useState('');
  const pinRef = useRef<string | null>(null);

  const [failure, setFailure] = useState<MessageFailure | null>(null);
  const [writing, setWriting] = useState(false);
  const [ask, setAsk] = useState<ReplaceAsk | null>(null);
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
    setWroteDown(false);
  }, []);
  const drop = useCallback(() => {
    pinRef.current = null;
    dropEntries();
  }, [dropEntries]);

  // The hosting screen stays while the flow runs; the shell holds its sheet and its reload watch.
  useEffect(() => holdSetup(host), [host]);
  // Keyed on the stable `hold` callback: the context value itself changes with every hold.
  const shellHold = shell?.hold;
  useEffect(() => (shellHold ? shellHold('setup') : undefined), [shellHold]);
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
  const replacing = replace || provider.hasLocalWallet;
  const newPhrase = provider.newPhrase;
  useEffect(() => {
    if (flow !== 'create' || machine.written) return;
    let live = true;
    setPhrase(null);
    setWroteDown(false);
    setFailure(null);
    newPhrase(count, replacing).then(
      (drawn) => {
        if (live) setPhrase(drawn.split(' '));
      },
      (cause: unknown) => {
        if (!live) return;
        const described = describeFailure(cause, 'phrase');
        setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
      }
    );
    return () => {
      live = false;
    };
    // `replacing` is read once per length: a change of it mid-flow must not draw a new phrase.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, count, newPhrase]);

  // The flow ends through the host.
  useEffect(() => {
    if (machine.exit === null) return;
    drop();
    if (machine.exit === 'done') onDone();
    else onCancel();
  }, [machine.exit, drop, onDone, onCancel]);

  const step = currentStep(machine);
  // The PIN goes once the passkey step is behind (or was never there).
  useEffect(() => {
    if (step === 'done') pinRef.current = null;
  }, [step]);
  const subject: ReplaceSubject = flow === 'create' ? 'create' : flow === 'import' ? 'key' : 'phrase';

  const dirty =
    flow === 'create'
      ? machine.index > 0 || wroteDown
      : flow === 'restore'
        ? restoreWords.some((word) => word.trim().length > 0)
        : key.length > 0;

  // Inside the shell's window layer (desktop), its Close control and Escape leave through the flow: with something
  // entered they open the discard prompt instead of closing the layer at once.
  const root = useRef<HTMLDivElement>(null);
  const guard = useRef({ dirty, prompt: false });
  guard.current = { dirty, prompt: machine.prompt !== null || ask !== null };
  useEffect(() => {
    if (host !== 'shell') return;
    const layer = root.current?.closest<HTMLElement>('[data-window-layer]');
    if (!layer) return;
    const held = () => guard.current.dirty && !guard.current.prompt;
    const onClick = (event: MouseEvent) => {
      const close = event.target instanceof Element ? event.target.closest('[data-window-close]') : null;
      if (!close || !layer.contains(close) || !held()) return;
      event.preventDefault();
      event.stopPropagation();
      send({ type: 'cancel', dirty: true });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !held()) return;
      const target = event.target instanceof Node ? event.target : null;
      if (target !== null && target !== document.body && !layer.contains(target)) return;
      event.preventDefault();
      send({ type: 'cancel', dirty: true });
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [host, send]);

  const entryStep = flow === 'create' ? 'pin' : 'entry';
  const goTo = (target: typeof step) =>
    setMachine((state) => ({ ...state, index: Math.max(0, state.steps.indexOf(target)) }));

  /** Writes the wallet with the confirmations given so far. */
  const write = async () => {
    const pin = pinRef.current;
    if (pin === null) return;
    const { replace: replaceOk, loss } = confirmed.current;
    setWriting(true);
    setFailure(null);
    try {
      if (flow === 'create') await provider.create((phrase ?? []).join(' '), pin, replaceOk, loss);
      else if (flow === 'restore') await provider.restore(restoreWords.join(' ').trim().toLowerCase(), pin, replaceOk, loss);
      else await provider.importKey(key, pin, replaceOk, loss);
      setAsk(null);
      dropEntries();
      send({ type: 'written' });
      settle(true);
    } catch (cause) {
      const described = describeFailure(cause, flow === 'import' ? 'key' : 'phrase');
      if (described.kind === 'exists') {
        setAsk({ stage: 'replace' });
      } else if (described.kind === 'loss') {
        setAsk({ stage: 'loss' });
      } else {
        setAsk(null);
        pinRef.current = null;
        confirmed.current = { replace: false, loss: false };
        setFailure(described);
        settle(false);
        // A refused phrase or key is fixed where it was entered.
        if (!described.pin && flow !== 'create') goTo(entryStep);
      }
    } finally {
      setWriting(false);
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
    void write();
  };

  const cancelAsk = () => {
    setAsk(null);
    pinRef.current = null;
    confirmed.current = { replace: false, loss: false };
    setFailure(EXISTS_NOTICE);
    settle(false);
    if (flow !== 'create') goTo(entryStep);
  };

  const unlockExisting = () => {
    drop();
    void provider.unlockExisting().then(onDone, () => undefined);
  };

  const shown = indicator(machine);
  const frame: FrameBase = {
    host,
    onBack: canGoBack(machine) ? () => send({ type: 'back', dirty }) : undefined,
    closes: host === 'shell' && machine.index === 0,
    steps: shown ?? undefined,
  };

  let body: JSX.Element;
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
        />
      );
      break;
    case 'confirm':
      body = phrase ? (
        <PhraseConfirm frame={frame} words={phrase} onConfirmed={() => send({ type: 'forward' })} />
      ) : (
        <PhraseShown
          frame={frame}
          words={null}
          count={count}
          onCount={setCount}
          wroteDown={wroteDown}
          onWroteDown={setWroteDown}
          onContinue={() => undefined}
        />
      );
      break;
    case 'entry':
      body =
        flow === 'import' ? (
          <ImportKey
            frame={frame}
            value={key}
            onValue={(value) => {
              setKey(value);
              setFailure(null);
            }}
            onSubmit={() => send({ type: 'forward' })}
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
            }}
            onSubmit={() => send({ type: 'forward' })}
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
          onOpen={() => send({ type: 'forward' })}
        />
      );
      break;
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
      />
    </div>
  );
}
