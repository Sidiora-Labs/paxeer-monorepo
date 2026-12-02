'use client';

import { useState } from 'react';
import { KeyRound, Mail, Plus, RotateCcw, Wallet } from 'lucide-react';
import { Notice } from '@/components/ui/feedback';
import { ListGroup, ListRow } from '@/components/ui/rows';
import { cn } from '@/lib/cn';
import { useSetupProvider } from './provider';
import type { SetupFlow } from './types';
import { WORDING as W } from './wording';

/**
 * The "Add or connect" choice: new, restored or imported wallet on this device, the account wallet, or a browser
 * wallet. The caller's container (the accounts sheet page, the desktop dialog, the first-run welcome) frames it.
 */
export function AddOrConnect({
  onChoose,
  onConnected,
  surface = 'card',
  hideTitle = false,
}: {
  onChoose(flow: SetupFlow | 'embedded'): void;
  /** A browser wallet connected (the provider switched to it). */
  onConnected?(): void;
  /** card on a page; raised inside a sheet. */
  surface?: 'card' | 'raised';
  /** The container already shows the title. */
  hideTitle?: boolean;
}): JSX.Element {
  const provider = useSetupProvider();
  const [connecting, setConnecting] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const local = provider.localAvailable;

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
        <ListRow
          icon={<Plus aria-hidden="true" />}
          title={W.addCreate}
          sub={W.addCreateSub}
          disabled={!local}
          onClick={() => onChoose('create')}
        />
        <ListRow
          icon={<RotateCcw aria-hidden="true" />}
          title={W.addRestore}
          sub={W.addRestoreSub}
          disabled={!local}
          onClick={() => onChoose('restore')}
        />
        <ListRow
          icon={<KeyRound aria-hidden="true" />}
          title={W.addImport}
          sub={W.addImportSub}
          disabled={!local}
          onClick={() => onChoose('import')}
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
    </div>
  );
}
