'use client';

import { useEffect, useState, type ReactNode } from 'react';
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
];

/** The step that runs each setup flow (its own steps are not history entries). */
const SETUP_STEP: Record<SetupFlow, OnboardingStep> = {
  create: 'create-phrase',
  restore: 'restore-phrase',
  import: 'import-key',
};
const SETUP_FLOW: Partial<Record<OnboardingStep, SetupFlow>> = {
  'create-phrase': 'create',
  'restore-phrase': 'restore',
  'import-key': 'import',
};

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
        error={setupError ? copy.setupReason : connecting ? null : (wallet.error ?? null)}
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

  const setupFlow = SETUP_FLOW[step];
  if (setupFlow) {
    // The setup flow draws its own first-run frame (header, back row, card, footer) as the whole page.
    return (
      <SetupFlowPage
        key={setupFlow}
        flow={setupFlow}
        host="first-run"
        replace={wallet.hasLocalWallet || wallet.localState.hasWallet}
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
