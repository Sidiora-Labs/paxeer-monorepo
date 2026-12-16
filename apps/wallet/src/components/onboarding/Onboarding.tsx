'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useWallet } from '@/wallet/WalletProvider';
import { WalletSetup as SetupFlowPage, type SetupFlow } from '@/widgets/walletSetup';
import { LockKeyhole } from 'lucide-react';
import { shortForm } from '@/components/ui/kit-styles';
import { ListGroup, ListRow } from '@/components/ui/rows';
import { signInReturnRepository } from '@/app/auth/return-address';
import { signInDraftRepository } from './sign-in-state';
import { EmbeddedSignIn } from './EmbeddedSignIn';
import { useOnboardingCopy } from './onboarding-copy';
import { SelfCustodyOptions } from './SelfCustodyOptions';
import {
  useOnboardingStep,
  type OnboardingStep,
  type OnboardingStepApi,
} from './use-onboarding-step';
import { WalletSetup } from './WalletSetup';
import { Welcome } from './Welcome';
import { LegacyImport } from '@/widgets/walletSetup/LegacyImport';
import { RestoreEntry } from '@/widgets/walletSetup/RestoreEntry';
import { DoneStep, PasskeyStep, PinStep } from '@/widgets/walletSetup/FinishSteps';
import { DiscardPrompt, ReplacePrompt } from '@/widgets/walletSetup/Prompts';
import { describeFailure, existsNotice, type SetupFailure } from '@/widgets/walletSetup/errors';
import { holdSetup } from '@/widgets/walletSetup/hold';
import { passkeySupported } from '@/widgets/walletSetup/provider';
import type { FrameBase } from '@/widgets/walletSetup/PhraseSteps';
import { Button, Dialog } from '@/components/ui/primitives';
import { useSetupWords } from '@/widgets/walletSetup/wording';
import { useInterface } from '@/theme/interface';

export type { OnboardingStep, OnboardingStepApi } from './use-onboarding-step';

interface OnboardingProps {
  initialStep?: OnboardingStep;
  onDone?: () => void;
  /**
   * Pages of the steps this host does not draw itself (PIN, passkey and the self-custody flows).
   * Return null for a step that is not yours; the host then shows the welcome.
   */
  renderStep?: (step: OnboardingStep, api: OnboardingStepApi) => ReactNode | null;
  /** The device groups of the "Use your own keys" page (unlock row, "This device" group, its footnote). */
  deviceOptions?: (api: OnboardingStepApi) => ReactNode;
}

const DRAWN_HERE: readonly OnboardingStep[] = [
  'welcome',
  'embedded-signin',
  'embedded-code',
  'embedded-setup',
  'self-custody',
  'create-phrase',
  'restore-phrase',
  'import-key',
  'legacy-import',
];

/** The step that runs each setup flow (its own steps are not history entries). */
const SETUP_STEP: Record<SetupFlow, OnboardingStep> = {
  create: 'create-phrase',
  restore: 'restore-phrase',
  import: 'import-key',
  legacy: 'legacy-import',
};
const SETUP_FLOW: Partial<Record<OnboardingStep, SetupFlow>> = {
  'create-phrase': 'create',
  'restore-phrase': 'restore',
  'import-key': 'import',
};

/** Recovering a locked device takes a phrase and new PIN before asking to replace it. */
function FirstRunRestore({ onCancel, onDone }: { onCancel(): void; onDone(): void }) {
  const W = useSetupWords();
  const EXISTS_NOTICE = existsNotice(W);
  const wallet = useWallet();
  const desktop = useInterface() === 'desktop';
  const [step, setStep] = useState<'entry' | 'pin' | 'passkey' | 'done'>('entry');
  const [count, setCount] = useState<12 | 24>(12);
  const [words, setWords] = useState<string[]>(() => Array(12).fill(''));
  const [failure, setFailure] = useState<Extract<SetupFailure, { kind: 'message' }> | null>(null);
  const [ask, setAsk] = useState<'replace' | 'loss' | null>(null);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [passkey, setPasskey] = useState(false);
  const [ended, setEnded] = useState(false);
  const pin = useRef<string | null>(null);
  const working = useRef(false);
  const live = useRef(true);

  useEffect(() => (ended ? undefined : holdSetup('first-run')), [ended]);
  useEffect(() => {
    live.current = true;
    void passkeySupported().then((supported) => {
      if (live.current) setPasskey(supported);
    });
    return () => {
      live.current = false;
      pin.current = null;
    };
  }, []);

  const finish = (cancel = false) => {
    live.current = false;
    pin.current = null;
    setWords(Array(count).fill(''));
    setEnded(true);
    if (cancel) onCancel();
    else onDone();
  };
  const keepWallet = () => {
    if (working.current) return;
    pin.current = null;
    setAsk(null);
    setStep('entry');
    setFailure(EXISTS_NOTICE);
  };
  const unlock = async () => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await wallet.connectLocal();
      if (live.current) finish();
    } catch (error) {
      const described = describeFailure(error, 'phrase', W);
      if (live.current) setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };
  const write = async () => {
    if (working.current || pin.current === null || ask !== 'loss') return;
    working.current = true;
    setBusy(true);
    try {
      await wallet.resetWithSecret(
        { phrase: words.join(' ').trim().toLowerCase() },
        pin.current,
        true
      );
      if (!live.current) return;
      setAsk(null);
      setWords(Array(count).fill(''));
      setFailure(null);
      if (!passkey) pin.current = null;
      setStep(passkey ? 'passkey' : 'done');
    } catch (error) {
      pin.current = null;
      if (!live.current) return;
      const described = describeFailure(error, 'phrase', W);
      setFailure(described.kind === 'message' ? described : EXISTS_NOTICE);
      setAsk(null);
      setStep('entry');
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };
  const frame: FrameBase = {
    host: 'first-run',
    steps:
      step === 'done'
        ? undefined
        : { current: step === 'entry' ? 1 : step === 'pin' ? 2 : 3, total: passkey ? 3 : 2 },
    onBack:
      busy || step === 'passkey' || step === 'done'
        ? undefined
        : () => {
            pin.current = null;
            if (step === 'pin') setStep('entry');
            else if (words.some((word) => word.trim())) setDiscard(true);
            else finish(true);
          },
  };
  if (ended) return null;
  return (
    <div data-wallet-setup="restore" data-setup-step={step} className="contents">
      {step === 'entry' && (
        <RestoreEntry
          frame={frame}
          count={count}
          words={words}
          onCount={setCount}
          onWords={(value) => {
            setWords(value);
            setFailure(null);
          }}
          onSubmit={() => {
            setFailure(null);
            setStep('pin');
          }}
          failure={failure}
          onUnlock={() => void unlock()}
          busy={busy}
        />
      )}
      {step === 'pin' && (
        <PinStep
          frame={frame}
          deviceLock={false}
          onPin={async (value) => {
            pin.current = value;
            setAsk('replace');
          }}
          onUnlock={() => void unlock()}
          failure={failure}
          busy={busy}
        />
      )}
      {step === 'passkey' && (
        <PasskeyStep
          frame={frame}
          pin={pin.current}
          onNext={() => {
            pin.current = null;
            setStep('done');
          }}
        />
      )}
      {step === 'done' && (
        <DoneStep
          frame={frame}
          subject="phrase"
          idleMinutes={wallet.localIdleMinutes}
          onOpen={() => finish()}
        />
      )}
      <Dialog
        open={ask === 'replace'}
        variant={desktop ? 'dialog' : 'sheet'}
        title={W.replaceTitle}
        description={W.replaceBodyPhrase}
        closeLabel={W.cancel}
        closeDisabled={busy}
        onClose={keepWallet}
      >
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="danger" disabled={busy} onClick={() => setAsk('loss')}>
            {W.replaceAction}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={keepWallet}>
            {W.cancel}
          </Button>
          <Button variant="text" disabled={busy} onClick={() => void unlock()}>
            {W.unlockIt}
          </Button>
        </div>
      </Dialog>
      <ReplacePrompt
        open={ask === 'loss'}
        stage="loss"
        subject="phrase"
        busy={busy}
        onConfirm={() => void write()}
        onCancel={keepWallet}
        onUnlock={() => void unlock()}
      />
      <DiscardPrompt
        open={discard}
        onDiscard={() => finish(true)}
        onKeep={() => setDiscard(false)}
      />
    </div>
  );
}

function FirstRunSetup({
  flow,
  onCancel,
  onDone,
}: {
  flow: SetupFlow;
  onCancel(): void;
  onDone(): void;
}) {
  const wallet = useWallet();
  // Keep the selected flow mounted when recovery changes the provider's lock state.
  const [recover] = useState(
    () =>
      flow === 'restore' &&
      (wallet.hasLocalWallet || wallet.localState?.hasWallet) &&
      wallet.localState?.locked
  );
  if (recover) return <FirstRunRestore onCancel={onCancel} onDone={onDone} />;
  return (
    <SetupFlowPage
      flow={flow}
      host="first-run"
      replace={wallet.hasLocalWallet || wallet.localState.hasWallet}
      onCancel={onCancel}
      onDone={onDone}
    />
  );
}

/**
 * The onboarding step host: the full-screen frame outside the shell for signed-out and connecting
 * sessions. Steps are history entries (`history.state.onboarding`, step names only).
 */
export function Onboarding({
  initialStep,
  onDone,
  renderStep,
  deviceOptions,
}: OnboardingProps = {}) {
  const wallet = useWallet();
  const copy = useOnboardingCopy();
  const api = useOnboardingStep(initialStep ?? 'welcome');
  const { step, go, back } = api;
  const [error, setError] = useState<string | null>(null);

  const connectingEmbedded = wallet.status === 'connecting' && wallet.mode === 'embedded';
  const connecting = wallet.status === 'connecting';

  // A verified sign-in moves on to the setup page in place (no history entry of its own).
  useEffect(() => {
    if (connectingEmbedded && step !== 'embedded-setup') go('embedded-setup', 'replace');
  }, [connectingEmbedded, step, go]);

  const embeddedReady = wallet.status === 'ready' && wallet.mode === 'embedded';
  const hasDevice = wallet.hasLocalWallet || wallet.localState?.hasWallet;
  const address = wallet.localState?.address;
  const deviceSubtitle = address ? (
    <>
      {copy.deviceWallet} ·{' '}
      <span className="font-mono" aria-label={address}>
        {shortForm(address)}
      </span>
    </>
  ) : (
    copy.deviceWallet
  );
  const [retry, setRetry] = useState(0);
  const [setupError, setSetupError] = useState(false);

  useEffect(() => {
    if (embeddedReady && wallet.embeddedLock) onDone?.();
  }, [embeddedReady, wallet.embeddedLock, onDone]);

  const unlockDevice = async () => {
    setError(null);
    try {
      await wallet.connectLocal();
      go('welcome', 'replace');
    } catch {
      setError(copy.walletNotConnected);
    }
  };

  const unlockRow = hasDevice ? (
    <ListGroup surface="raised">
      <ListRow
        kind="nav"
        icon={<LockKeyhole />}
        size={72}
        title={copy.unlockDevice}
        sub={deviceSubtitle}
        label={`${copy.unlockDevice}${address ? `, ${address}` : ''}`}
        disabled={wallet.busy}
        onClick={() => void unlockDevice()}
        className="desktop:bg-pax-control"
      />
    </ListGroup>
  ) : undefined;

  const backToSignIn = async () => {
    try {
      await wallet.signOut();
      setSetupError(false);
      go('embedded-signin', 'replace');
    } catch {
      setSetupError(true);
    }
  };

  const connectInjected = async (uuid: string) => {
    setError(null);
    try {
      await wallet.connectInjected(uuid);
    } catch (err) {
      setError(copy.walletNotConnected);
    }
  };

  const shownError = error ?? (wallet.error ? copy.walletNotConnected : null);

  if (step === 'embedded-setup' || connectingEmbedded || embeddedReady) {
    return (
      <WalletSetup
        key={retry}
        ready={embeddedReady}
        error={
          setupError ? copy.setupReason : connecting ? null : wallet.error ? copy.setupReason : null
        }
        onBackToStart={() => void backToSignIn()}
        onRetry={() => {
          setSetupError(false);
          setRetry((value) => value + 1);
          void wallet.connectEmbedded().catch(() => setSetupError(true));
        }}
        onProtect={wallet.setEmbeddedLock}
        onDone={() => {
          signInDraftRepository.remove();
          signInReturnRepository.remove();
          go('welcome', 'replace');
          onDone?.();
        }}
      />
    );
  }

  if (step === 'embedded-signin' || step === 'embedded-code') {
    return (
      <EmbeddedSignIn
        codeStep={step === 'embedded-code'}
        onBack={() => back(step === 'embedded-code' ? 'embedded-signin' : 'welcome')}
        onCodeSent={() => go('embedded-code')}
        // The code step was pushed over the email step: going back to it leaves no second email entry.
        onDifferentEmail={() => back('embedded-signin')}
      />
    );
  }

  if (step === 'legacy-import') {
    return (
      <LegacyImport
        host="first-run"
        onCancel={() => back('self-custody')}
        onDone={() => {
          go('welcome', 'replace');
          onDone?.();
        }}
      />
    );
  }

  const setupFlow = SETUP_FLOW[step];
  if (setupFlow) {
    if (wallet.status === 'loading') return null;
    // The setup flow draws its own first-run frame (header, back row, card, footer) as the whole page.
    return (
      <FirstRunSetup
        key={setupFlow}
        flow={setupFlow}
        // Cancel returns to the choice; a written wallet makes the provider ready and the shell takes over.
        onCancel={() => back('self-custody')}
        onDone={() => go('welcome', 'replace')}
      />
    );
  }

  if (step === 'self-custody') {
    return (
      <SelfCustodyOptions
        injected={wallet.injected}
        busy={wallet.busy}
        error={shownError}
        onBack={() => {
          setError(null);
          back('welcome');
        }}
        onConnectInjected={(uuid) => void connectInjected(uuid)}
        deviceOptions={deviceOptions?.(api)}
        unlockRow={unlockRow}
        replacing={hasDevice}
        localAvailable={wallet.localAvailable}
        onSetup={(flow) => {
          setError(null);
          go(SETUP_STEP[flow]);
        }}
      />
    );
  }

  if (!DRAWN_HERE.includes(step)) {
    const page = renderStep?.(step, api);
    if (page) return <>{page}</>;
  }

  return (
    <Welcome
      embeddedAvailable={wallet.embeddedAvailable}
      configError={wallet.configError}
      selfCustodyAvailable={wallet.localAvailable || wallet.injected.length > 0}
      busy={wallet.busy}
      error={shownError}
      deviceOptions={unlockRow}
      onLegacy={() => go('legacy-import')}
      onEmbedded={() => {
        setError(null);
        go('embedded-signin');
      }}
      onSelfCustody={() => {
        setError(null);
        go('self-custody');
      }}
    />
  );
}
