'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { PortfolioWidget } from './PortfolioWidget';
import { ManageTokensSheet } from './ManageTokensSheet';
import { toggleBalanceMask, useBalanceMasked } from './balanceMask';
import { usePortfolioWords } from './words';
import { useInterface } from '@/theme/interface';

function PortfolioRoute() {
  const a = useViewAdapters();
  const { openSheet } = useShell();
  const masked = useBalanceMasked();
  const w = usePortfolioWords();
  // Desktop: Hide balances sits in the overview row of the page, not in the bar.
  const desktop = useInterface() === 'desktop';
  useShellHeader(
    {
      variant: 'root-account',
      trailing: desktop
        ? undefined
        : [
        {
          icon: masked ? <EyeOff aria-hidden="true" className="size-5" /> : <Eye aria-hidden="true" className="size-5" />,
          label: masked ? w.showBalances : w.hideBalances,
          onPress: toggleBalanceMask,
        },
      ],
    },
    [masked, w, desktop]
  );
  return (
    <PortfolioWidget
      onNavigate={a.onNavigate}
      onTokenDetail={a.onTokenDetail}
      onTxDetail={a.onTxDetail}
      onManageTokens={() => openSheet({ name: 'manage-tokens' })}
    />
  );
}

function ManageTokensRoute() {
  const [query, setQuery] = useState('');
  const w = usePortfolioWords();
  useShellHeader(
    {
      variant: 'sheet-root-search',
      title: w.manageTokens,
      search: { value: query, placeholder: w.searchTokens, onChange: setQuery },
    },
    [query, w]
  );
  // First Escape in the header search clears the query; the next one closes the sheet.
  useEffect(() => {
    if (!query) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.key !== 'Escape' || !(target instanceof HTMLInputElement)) return;
      if (!target.closest('[data-shell-header]')) return;
      event.preventDefault();
      setQuery('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [query]);
  return <ManageTokensSheet query={query} />;
}

registerShellRoute({ screen: 'portfolio', kind: 'tab', parent: 'portfolio', component: PortfolioRoute });
// Desktop: from the token card it opens as a 320 popover; opened by its address it is a 420 dialog.
registerShellRoute({
  screen: 'manage-tokens',
  kind: 'sheet',
  parent: 'portfolio',
  component: ManageTokensRoute,
  desktop: { form: 'dialog', width: 420 },
});
