'use client';

/**
 * The token page's action band (Receive, Send, Swap), the same band as the Wallet tab.
 * Send and Swap need a known precision; Send works at any balance.
 */

import { ActionBand, BandIcon, type BandAction } from '@/widgets/portfolio/ActionBand';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { cn } from '@/lib/cn';
import { useTokenDetailWords } from './words';
import type { TokenActionRoute } from './navigation';
import type { AppRoute } from '@/widgets/shell/useAppRoute';

export interface TokenActionsProps {
  tokenId: string;
  onNavigate: (route: AppRoute) => void;
  onTokenNavigate?: (route: TokenActionRoute) => void;
  onSendToken?: (tokenAddress: string) => void;
  precisionKnown?: boolean;
  /** Desktop: the pills share the width of the balance card. */
  stretch?: boolean;
  className?: string;
}

export function TokenActions({
  tokenId,
  onNavigate,
  onSendToken,
  onTokenNavigate,
  precisionKnown = true,
  stretch = false,
  className,
}: TokenActionsProps) {
  const words = useTokenDetailWords();
  const w = usePortfolioWords();
  const actions: BandAction[] = [
    {
      id: 'receive',
      label: w.receive,
      icon: <BandIcon name="qr-code" />,
      onPress: () =>
        onTokenNavigate
          ? onTokenNavigate({ name: 'receive', token: tokenId })
          : onNavigate('receive'),
    },
    {
      id: 'send',
      label: w.send,
      icon: <BandIcon name="send" />,
      primary: true,
      disabled: !precisionKnown,
      onPress: () => {
        if (!precisionKnown) return;
        if (onSendToken) onSendToken(tokenId);
        else onNavigate('send');
      },
    },
    {
      id: 'swap',
      label: w.swap,
      icon: <BandIcon name="swap" />,
      disabled: !precisionKnown,
      onPress: () => {
        if (!precisionKnown) return;
        if (onTokenNavigate) onTokenNavigate({ name: 'swap', token: tokenId });
        else onNavigate('swap');
      },
    },
  ];
  return (
    <div className={className}>
      <ActionBand
        actions={actions}
        label={w.actions}
        stretch={stretch}
        className="desktop:flex-wrap desktop:[&>button]:min-w-fit desktop:[&>button]:basis-auto desktop:[&>button]:h-auto desktop:[&>button]:min-h-hit desktop:[&>button]:py-2 desktop:[&>button>span]:whitespace-normal"
      />
      {!precisionKnown && (
        <p
          className={cn(
            'mt-2 px-4 text-center text-footnote text-pax-secondary',
            'desktop:px-0 desktop:text-start'
          )}
        >
          {words.precisionUnknown}
        </p>
      )}
    </div>
  );
}
