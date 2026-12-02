'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { useLocale } from '@/providers/LocaleProvider';
import { TransactionsWidget } from './TransactionsWidget';

function TransactionsRoute() {
  const a = useViewAdapters();
  const shell = useShell();
  const title = useLocale().t.activity.title;
  useShellHeader({ variant: 'root-account', title, largeTitle: true }, [title]);
  return (
    <TransactionsWidget
      onTxDetail={a.onTxDetail}
      onToast={(title) => shell.toast({ title, variant: 'success' })}
    />
  );
}

registerShellRoute({
  screen: 'transactions',
  kind: 'tab',
  parent: 'transactions',
  component: TransactionsRoute,
  /* Desktop: the wide page, one column of day groups under the toolbar. */
  desktop: { layout: 'wide', form: 'page' },
});
