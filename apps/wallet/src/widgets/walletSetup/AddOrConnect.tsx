'use client';

import { useRef, useState } from 'react';
import { KeyRound, Mail, Plus, RotateCcw, Wallet } from 'lucide-react';
import { Notice } from '@/components/ui/feedback';
import { ListGroup, ListRow } from '@/components/ui/rows';
import { cn } from '@/lib/cn';
import { useSetupProvider } from './provider';
import type { SetupFlow } from './types';
import { useSetupWords } from './wording';

/**
 * The "Add or connect" choice: new, restored or imported wallet on this device, the account wallet, or a browser
 * wallet. The caller's container (the accounts sheet page, the desktop dialog, the first-run welcome) frames it.
 */
export function AddOrConnect({
  onChoose,
  onConnected,
  onDerived,
  surface = 'card',
  hideTitle = false,
}: {
  onChoose(flow: SetupFlow | 'embedded'): void;
  /** A browser wallet connected (the provider switched to it). */
  onConnected?(): void;
  /** A recovery phrase account was added; the active account is unchanged. */
  onDerived?(): void;
  /** card on a page; raised inside a sheet. */
  surface?: 'card' | 'raised';
  /** The container already shows the title. */
  hideTitle?: boolean;
}): JSX.Element {
  const W = useSetupWords();
  const provider = useSetupProvider();
  const [connecting, setConnecting] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [addFailed, setAddFailed] = useState(false);
  const pending = useRef(false);
  const local = provider.localAvailable;
  const phrases = provider.accounts.filter(
    (account, index, accounts) =>
      account.mode === 'local' &&
      account.kind === 'phrase' &&
      account.secretId !== null &&
      accounts.findIndex((other) => other.secretId === account.secretId) === index
  );

  const chooseDevice = async (flow: SetupFlow) => {
    if (provider.hasLocalWallet && provider.locked) {
      await provider.unlockExisting();
      return;
    }
    onChoose(flow);
  };
  const derive = async (secretId: string) => {
    if (pending.current) return;
    pending.current = true;
    setAdding(secretId);
    setAddFailed(false);
    try {
      if (provider.locked) await provider.unlockExisting();
      else {
        await provider.addDerivedAccount(secretId);
        onDerived?.();
      }
    } catch {
      setAddFailed(true);
    } finally {
      pending.current = false;
      setAdding(null);
    }
  };

  const connect = async (uuid: string) => {
    setConnecting(uuid);
    setFailed(false);
    try {
      await provider.connectBrowserWallet(uuid);
      onConnected?.();
    } catch {
      setFailed(true);
    } finally {
      setConnecting(null);
    }
  };

  return (
    <div data-view="add-or-connect" className="flex w-full flex-col gap-6">
      <h2
        className={cn(
          'text-large-title font-bold text-pax-strong desktop:text-size-24 desktop:font-semibold',
          hideTitle && 'sr-only'
        )}
      >
        {W.addTitle}
      </h2>
      <ListGroup
        eyebrow={W.addThisDevice}
        surface={surface}
        footnote={local ? W.addFootnote : W.addUnavailable}
      >
        {local &&
          phrases.map((account) => (
            <ListRow
              key={account.secretId!}
              icon={<Plus aria-hidden="true" />}
              title={W.addDerived(account.name)}
              loading={adding === account.secretId}
              disabled={adding !== null}
              onClick={() => void derive(account.secretId!)}
            />
          ))}
        <ListRow
          icon={<Plus aria-hidden="true" />}
          title={W.addCreate}
          sub={W.addCreateSub}
          disabled={!local}
          onClick={() => void chooseDevice('create').catch(() => setAddFailed(true))}
        />
        <ListRow
          icon={<RotateCcw aria-hidden="true" />}
          title={W.addRestore}
          sub={W.addRestoreSub}
          disabled={!local}
          onClick={() => void chooseDevice('restore').catch(() => setAddFailed(true))}
        />
        <ListRow
          icon={<KeyRound aria-hidden="true" />}
          title={W.addImport}
          sub={W.addImportSub}
          disabled={!local}
          onClick={() => void chooseDevice('import').catch(() => setAddFailed(true))}
        />
      </ListGroup>
      {provider.embeddedAvailable && (
        <ListGroup surface={surface}>
          <ListRow
            icon={<Mail aria-hidden="true" />}
            title={W.addEmbedded}
            sub={W.addEmbeddedSub}
            onClick={() => onChoose('embedded')}
          />
        </ListGroup>
      )}
      <ListGroup eyebrow={W.addBrowser} surface={surface} footnote={W.addBrowserSub}>
        {provider.browserWallets.length > 0 ? (
          provider.browserWallets.map((choice) => (
            <ListRow
              key={choice.uuid}
              icon={
                choice.icon ? (
                  <img src={choice.icon} alt="" className="size-glyph shrink-0 rounded-full" />
                ) : (
                  <Wallet aria-hidden="true" />
                )
              }
              title={choice.name}
              loading={connecting === choice.uuid}
              disabled={connecting !== null}
              onClick={() => void connect(choice.uuid)}
            />
          ))
        ) : (
          // Leads nowhere: a quiet line, no chevron.
          <ListRow kind="value" title={W.addBrowserNone} />
        )}
      </ListGroup>
      {failed && <Notice tone="error">{W.connectFailed}</Notice>}
      {addFailed && <Notice tone="error">{W.addFailed}</Notice>}
    </div>
  );
}
