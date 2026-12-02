'use client';

/**
 * The token page's action band (Send, Receive, Swap), the same band as the Wallet tab.
 * Send and Swap need a known precision; Send works at any balance.
 */

import { ActionBand, BandIcon, type BandAction } from '@/widgets/portfolio/ActionBand';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { cn } from '@/lib/cn';
import type { AppRoute } from '@/widgets/shell/useAppRoute';

export interface TokenActionsProps {
  tokenId: string;
  onNavigate: (route: AppRoute) => void;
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
  precisionKnown = true,
  stretch = false,
  className,
}: TokenActionsProps) {
  const w = usePortfolioWords();
  const actions: BandAction[] = [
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
    { id: 'receive', label: w.receive, icon: <BandIcon name="qr-code" />, onPress: () => onNavigate('receive') },
    {
      id: 'swap',
      label: w.swap,
      icon: <BandIcon name="swap" />,
      disabled: !precisionKnown,
      onPress: () => precisionKnown && onNavigate('swap'),
    },
  ];
  return (
    <div className={className}>
      <ActionBand actions={actions} label={w.actions} stretch={stretch} />
      {!precisionKnown && (
        <p className={cn('mt-2 px-4 text-center text-footnote text-pax-secondary', 'desktop:px-0 desktop:text-start')}>
          Token precision unavailable; sending and swapping are disabled.
        </p>
      )}
    </div>
  );
}
