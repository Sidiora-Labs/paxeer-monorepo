'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import type { ShellRoute } from '@/domains/shell';
import { Button, ButtonPair, SheetHeader } from '@/components/ui';
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { useLocale } from '@/providers/LocaleProvider';
import { useEffect, useState } from 'react';
import { DialogActions } from './DialogActions';
import { explorerUrl, openExplorerPath } from '@/lib/security/navigation';
import { useInterface } from '@/theme/interface';
import { TxDetailWidget, type TxDetailPinnedContext } from './TxDetailWidget';

/** Desktop: hands the view's title to the dialog heading the host draws (the dialog has its own close control). */
function DialogTitle({ title, onTitle }: { title: string; onTitle: (title: string) => void }) {
  useEffect(() => onTitle(title), [title, onTitle]);
  return null;
}

function TxDetailRoute({ route }: { route: ShellRoute }) {
  const a = useViewAdapters();
  const shell = useShell();
  const { t: catalog } = useLocale();
  const t = catalog.activity;
  const desktop = useInterface() === 'desktop';
  const [title, setTitle] = useState('');
  useShellHeader({ variant: 'sheet-root', hidden: true, title: title || undefined }, [title]);
  const hash = route.name === 'tx-detail' ? route.hash : '';

  const pinned = ({
    state,
    hash: txHash,
    network,
    retry,
    refetch,
    refetching,
  }: TxDetailPinnedContext) => {
    if (state === 'loading') return null;
    const hasExplorer = explorerUrl(`/tx/${txHash}`, network) !== null;
    const explorer = hasExplorer ? (
      <Button
        size="block"
        variant={state === 'confirmed' || state === 'pending' ? 'primary' : 'secondary'}
        onClick={() => openExplorerPath(`/tx/${txHash}`, network)}
      >
        {t.viewInExplorer}
      </Button>
    ) : null;
    const retryAction =
      state === 'error' ? (
        <Button size="block" loading={refetching} onClick={refetch}>
          {t.tryAgain}
        </Button>
      ) : state === 'failed' && retry ? (
        <Button
          size="block"
          onClick={() =>
            shell.openSheet({
              name: 'send',
              token: retry.token,
              to: retry.to,
              ...(retry.amount ? { amount: retry.amount } : {}),
              ...(retry.chain ? { chain: retry.chain } : {}),
            })
          }
        >
          {t.tryAgain}
        </Button>
      ) : null;
    if (!explorer && !retryAction) return null;
    const actions =
      explorer && retryAction ? (
        <ButtonPair vertical={state === 'error'}>
          {explorer}
          {retryAction}
        </ButtonPair>
      ) : (
        (explorer ?? retryAction)
      );
    return desktop ? (
      <DialogActions>{actions}</DialogActions>
    ) : (
      <ShellPinnedActions>{actions}</ShellPinnedActions>
    );
  };

  return (
    <TxDetailWidget
      txHash={hash}
      onBack={a.onBack}
      onPaxscan={a.onPaxscan}
      header={(title) =>
        desktop ? (
          <DialogTitle title={title} onTitle={setTitle} />
        ) : (
          <SheetHeader
            title={title}
            leadingKind="close"
            leadingLabel={catalog.common.close}
            onLeading={() => shell.closeSheet()}
          />
        )
      }
      pinned={pinned}
      onConfirmed={() => shell.toast({ title: t.txConfirmed, variant: 'success' })}
      onTransferToken={(token, symbol) => {
        shell.replace({ name: 'token-detail', token, symbol });
      }}
    />
  );
}

registerShellRoute({
  screen: 'tx-detail',
  kind: 'sheet',
  parent: 'transactions',
  component: TxDetailRoute,
  /* Desktop: a 420 dialog over the page, with its own address. */
  desktop: { form: 'dialog', width: 420 },
});
