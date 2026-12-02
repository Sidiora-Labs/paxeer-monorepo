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
  const explorer = (path: string) => shell.openExplorer(path);

  const pinned = ({ state, hash: txHash, retry, refetch, refetching }: TxDetailPinnedContext) => {
    if (state === 'loading') return null;
    if (state === 'error')
      return (
        <ShellPinnedActions>
          <ButtonPair vertical>
            <Button loading={refetching} onClick={refetch}>
              {t.tryAgain}
            </Button>
            <Button variant="text" onClick={() => explorer(`/tx/${txHash}`)}>
              {t.viewInExplorer}
            </Button>
          </ButtonPair>
        </ShellPinnedActions>
      );
    if (state === 'failed' && retry)
      return (
        <ShellPinnedActions>
          <ButtonPair>
            <Button variant="secondary" onClick={() => explorer(`/tx/${txHash}`)}>
              {t.viewInExplorer}
            </Button>
            <Button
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
          </ButtonPair>
        </ShellPinnedActions>
      );
    return (
      <ShellPinnedActions>
        <Button onClick={() => explorer(`/tx/${txHash}`)}>{t.viewInExplorer}</Button>
      </ShellPinnedActions>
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
      onCopied={() => shell.toast({ title: catalog.common.copied })}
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
