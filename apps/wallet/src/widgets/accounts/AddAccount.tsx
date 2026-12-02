'use client';

/**
 * "Add or connect wallet": the `add` page of the accounts route (phone: a sheet page; desktop: a
 * 420 dialog). Its body is the setup module's choice. A device choice (create, restore, import) on the
 * desktop closes the dialog first and then runs the flow in the shell's window layer from
 * `AccountSetupHost` (R42); on the phone the flow runs in this page and closes the sheet once done.
 * The account choice shows the email sign-in in place; a connected browser wallet closes the sheet.
 */
import { useState } from 'react';
import { EmbeddedSignIn } from '@/components/onboarding/EmbeddedSignIn';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { useWallet } from '@/wallet/WalletProvider';
import { AddOrConnect, WalletSetup, type SetupFlow } from '@/widgets/walletSetup';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { accountSetupHosted, startAccountSetup } from './setupWindow';

export function AddAccount() {
  const { t } = useLocale();
  const { pop, closeSheet } = useShell();
  const { hasLocalWallet } = useWallet();
  const desktop = useInterface() === 'desktop';
  const [flow, setFlow] = useState<SetupFlow | null>(null);
  const [signIn, setSignIn] = useState(false);
  const title = t.settings.addOrConnect;
  const chooseDevice = (choice: SetupFlow) => {
    // Desktop with the shell's host: the dialog closes before the window layer opens (R42).
    if (desktop && accountSetupHosted()) {
      closeSheet();
      startAccountSetup(choice);
      return;
    }
    setFlow(choice);
  };
  useShellHeader(
    { variant: 'sheet-pushed', title, onBack: signIn ? () => setSignIn(false) : pop },
    [title, signIn, pop]
  );

  return (
    <div data-accounts-add="" className="flex flex-col gap-6 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-2">
      {signIn ? (
        <EmbeddedSignIn onBack={() => setSignIn(false)} />
      ) : (
        <AddOrConnect
          surface={desktop ? 'card' : 'raised'}
          hideTitle
          onChoose={(choice) => (choice === 'embedded' ? setSignIn(true) : chooseDevice(choice))}
          onConnected={closeSheet}
        />
      )}
      {flow ? (
        <WalletSetup
          key={flow}
          flow={flow}
          host="shell"
          replace={hasLocalWallet}
          onDone={() => {
            setFlow(null);
            closeSheet();
          }}
          onCancel={() => setFlow(null)}
        />
      ) : null}
    </div>
  );
}
