'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { useState } from 'react';
import type { ShellRoute } from '@/domains/shell';
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useWallet } from '@/providers/WalletProvider';
import { tokenExplorerPath } from './navigation';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { TokenDetailWidget, resolveTokenDetailIdentity } from './TokenDetailWidget';

function TokenDetailRoute({ route }: { route: ShellRoute }) {
  const a = useViewAdapters();
  const shell = useShell();
  const { chainId } = useWallet();
  const token = route.name === 'token-detail' ? route.token : '';
  const symbol = route.name === 'token-detail' ? route.symbol : undefined;
  const [name, setName] = useState<string | null>(null);
  const { onPaxscan } = a;
  const resolved = resolveTokenDetailIdentity(token, chainId);
  const explorerPath = tokenExplorerPath(resolved.tokenId, chainId);
  const w = usePortfolioWords();
  // Title: the token name once known; before data the symbol of the link, then "Token".
  const title = name ?? symbol ?? w.tokenFallback;
  useShellHeader(
    {
      variant: 'pushed',
      title,
      trailing:
        explorerPath !== null
          ? [
              {
                icon: 'external-link',
                label: w.viewOnExplorer,
                onPress: () => onPaxscan(explorerPath),
              },
            ]
          : undefined,
    },
    [title, explorerPath, onPaxscan, w]
  );
  return (
    <TokenDetailWidget
      tokenId={token}
      onNavigate={a.onNavigate}
      onTxDetail={a.onTxDetail}
      onSendToken={a.onSendToken}
      onTokenNavigate={(next) => shell.navigate(next)}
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
