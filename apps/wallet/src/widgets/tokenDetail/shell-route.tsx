'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { useState } from 'react';
import type { ShellRoute } from '@/domains/shell';
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useShellHeader } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { TokenDetailWidget } from './TokenDetailWidget';

function TokenDetailRoute({ route }: { route: ShellRoute }) {
  const a = useViewAdapters();
  const token = route.name === 'token-detail' ? route.token : '';
  const symbol = route.name === 'token-detail' ? route.symbol : undefined;
  const [name, setName] = useState<string | null>(null);
  const { onPaxscan } = a;
  const w = usePortfolioWords();
  // Title: the token name once known; before data the symbol of the link, then "Token".
  const title = name ?? symbol ?? w.tokenFallback;
  useShellHeader(
    {
      variant: 'pushed',
      title,
      trailing:
        token && token !== 'pax'
          ? [
              {
                icon: 'external-link',
                label: w.viewOnExplorer,
                onPress: () => onPaxscan(`/token/${token}`),
              },
            ]
          : undefined,
    },
    [title, token, onPaxscan, w]
  );
  return (
    <TokenDetailWidget
      tokenId={token}
      onNavigate={a.onNavigate}
      onTxDetail={a.onTxDetail}
      onSendToken={a.onSendToken}
      onIdentity={setName}
    />
  );
}

registerShellRoute({
  screen: 'token-detail',
  kind: 'pushed',
  parent: 'portfolio',
  component: TokenDetailRoute,
});
