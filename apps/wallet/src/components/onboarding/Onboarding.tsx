'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useWallet } from '@/wallet/WalletProvider';
import { WalletSetup as SetupFlowPage, type SetupFlow } from '@/widgets/walletSetup';
import { EmbeddedSignIn } from './EmbeddedSignIn';
import { useOnboardingCopy } from './onboarding-copy';
import { SelfCustodyOptions } from './SelfCustodyOptions';
import { useOnboardingStep, type OnboardingStep, type OnboardingStepApi } from './use-onboarding-step';
import { WalletSetup } from './WalletSetup';
import { Welcome } from './Welcome';

export type { OnboardingStep, OnboardingStepApi } from './use-onboarding-step';

interface OnboardingProps {
  initialStep?: OnboardingStep;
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
export function Onboarding({ initialStep, renderStep, deviceOptions }: OnboardingProps = {}) {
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

  // The setup page left without a result (signed out, no error): back to the welcome.
  useEffect(() => {
    if (step === 'embedded-setup' && !connecting && !wallet.error) go('welcome', 'replace');
  }, [step, connecting, wallet.error, go]);

  const connectInjected = async (uuid: string) => {
    setError(null);
    try {
      await wallet.connectInjected(uuid);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : copy.walletNotConnected);
    }
  };

  const shownError = error ?? wallet.error ?? null;

  if (step === 'embedded-setup' || connectingEmbedded) {
    return (
      <WalletSetup
        error={connecting ? null : (wallet.error ?? null)}
        onBackToStart={() => {
          setError(null);
          go('welcome', 'replace');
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
        onDone={() => undefined}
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
