'use client';

import { useState } from 'react';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { useWallet } from '@/wallet/WalletProvider';
import { WalletSetup, type SetupFlow } from '@/widgets/walletSetup';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { accountSetupHosted, startAccountSetup } from './setupWindow';
import { AccountChoices, accountOptions } from './AccountChoices';
import { AccountSignIn, completeAccountSignIn } from './AccountSignIn';
import { SetupInputGuard } from './SetupInputGuard';
import { W } from './wording';
import { Button, ButtonPair, Dialog } from '@/components/ui';

export function AddAccount() {
  const { t } = useLocale();
  const { pop, closeSheet, toast, setDirty } = useShell();
  const wallet = useWallet();
  const desktop = useInterface() === 'desktop';
  const [flow, setFlow] = useState<SetupFlow | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [emailDirty, setEmailDirty] = useState(false);
  const [leavingEmail, setLeavingEmail] = useState(false);
  const title = signIn ? W.signIn : t.settings.addOrConnect;
  const chooseDevice = (choice: SetupFlow) => {
    if (
      !accountOptions({
        ...wallet,
        hasLocalWallet: wallet.hasLocalWallet || wallet.localState.hasWallet,
      }).device
    )
      return;
    if (desktop && accountSetupHosted()) {
      if (startAccountSetup(choice)) closeSheet();
      return;
    }
    setFlow(choice);
  };
  useShellHeader(
    {
      variant: 'sheet-pushed',
      title,
      hidden: Boolean(flow),
      onBack: signIn
        ? () => {
            if (emailDirty) setLeavingEmail(true);
            else setSignIn(false);
          }
        : pop,
    },
    [title, signIn, flow, pop, emailDirty]
  );
  return (
    <div
      data-accounts-add=""
      className="flex flex-col gap-6 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-2"
    >
      {flow ? (
        <SetupInputGuard onLeave={() => setFlow(null)}>
          <WalletSetup
            key={flow}
            flow={flow}
            host="shell"
            replace={false}
            onDone={() => {
              setDirty(false);
              setFlow(null);
              closeSheet();
            }}
            onCancel={() => {
              setDirty(false);
              setFlow(null);
            }}
          />
        </SetupInputGuard>
      ) : signIn ? (
        <AccountSignIn
          onDirtyChange={setEmailDirty}
          onDone={() => {
            completeAccountSignIn({ setDirty, closeSheet, toast });
          }}
        />
      ) : (
        <AccountChoices
          onChoose={(choice) => (choice === 'embedded' ? setSignIn(true) : chooseDevice(choice))}
          onConnected={() => closeSheet({ all: true })}
        />
      )}
      <Dialog
        open={leavingEmail}
        onClose={() => setLeavingEmail(false)}
        title={W.leaveTitle}
        description={W.leaveBody}
        footer={
          <ButtonPair destructive>
            <Button variant="secondary" onClick={() => setLeavingEmail(false)}>
              {W.stay}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setLeavingEmail(false);
                setDirty(false);
                setSignIn(false);
              }}
            >
              {W.leave}
            </Button>
          </ButtonPair>
        }
      >
        <span />
      </Dialog>
    </div>
  );
}
