'use client';

import { useState } from 'react';
import { KeyRound, Mail, Plus, RotateCcw, Wallet } from 'lucide-react';
import { ListGroup, ListRow, Notice } from '@/components/ui';
import { useWallet } from '@/wallet/WalletProvider';
import { isSignInMethodEnabled } from '@/wallet/sign-in-methods';
import type { SetupFlow } from '@/widgets/walletSetup';
import { WORDING as SETUP } from '@/widgets/walletSetup/wording';
import { W } from './wording';

export function accountOptions(wallet: {
  localAvailable: boolean;
  hasLocalWallet: boolean;
  mode: string | null;
  embeddedAvailable: boolean;
}) {
  return {
    device: wallet.localAvailable && !wallet.hasLocalWallet,
    email: wallet.embeddedAvailable && wallet.mode !== 'embedded' && isSignInMethodEnabled('email'),
  };
}

export function AccountChoices({
  onChoose,
  onConnected,
}: {
  onChoose(flow: SetupFlow | 'embedded'): void;
  onConnected(): void;
}) {
  const wallet = useWallet();
  const options = accountOptions({
    ...wallet,
    hasLocalWallet: wallet.hasLocalWallet || wallet.localState.hasWallet,
  });
  const [connecting, setConnecting] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const connect = async (uuid: string) => {
    if (connecting !== null) return;
    setConnecting(uuid);
    setFailed(false);
    try {
      await wallet.connectInjected(uuid);
      onConnected();
    } catch {
      setFailed(true);
    } finally {
      setConnecting(null);
    }
  };
  return (
    <div data-view="add-or-connect" className="flex w-full flex-col gap-6">
      {options.device ? (
        <ListGroup eyebrow={SETUP.addThisDevice} surface="raised" footnote={SETUP.addFootnote}>
          <ListRow
            icon={<Plus />}
            title={SETUP.addCreate}
            sub={SETUP.addCreateSub}
            onClick={() => onChoose('create')}
          />
          <ListRow
            icon={<RotateCcw />}
            title={SETUP.addRestore}
            sub={SETUP.addRestoreSub}
            onClick={() => onChoose('restore')}
          />
          <ListRow
            icon={<KeyRound />}
            title={SETUP.addImport}
            sub={SETUP.addImportSub}
            onClick={() => onChoose('import')}
          />
        </ListGroup>
      ) : (
        <Notice tone="info">
          {wallet.hasLocalWallet || wallet.localState.hasWallet
            ? W.localExists
            : W.localUnavailable}
        </Notice>
      )}
      {options.email ? (
        <ListGroup surface="raised">
          <ListRow
            icon={<Mail />}
            title={W.signIn}
            sub={SETUP.addEmbeddedSub}
            onClick={() => onChoose('embedded')}
          />
        </ListGroup>
      ) : null}
      <ListGroup eyebrow={SETUP.addBrowser} surface="raised" footnote={SETUP.addBrowserSub}>
        {wallet.injected.length ? (
          wallet.injected.map(({ info }) => (
            <ListRow
              key={info.uuid}
              icon={<Wallet />}
              title={info.name}
              loading={connecting === info.uuid}
              disabled={connecting !== null}
              onClick={() => void connect(info.uuid)}
            />
          ))
        ) : (
          <ListRow kind="value" title={SETUP.addBrowserNone} />
        )}
      </ListGroup>
      {failed ? <Notice tone="error">{W.connectFailed}</Notice> : null}
    </div>
  );
}
