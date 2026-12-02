'use client';

import { useReducer } from 'react';
import { TokenLogo, type TokenLogoSize } from '@/components/ui/identity';
import { tokenIconCandidates, type TokenIconInput } from '@/lib/token-icons/icons';

const failedSources = new Map<string, Set<string>>();

export function PortfolioTokenLogo({
  symbol,
  token,
  size = 40,
  className,
}: {
  symbol: string;
  token: TokenIconInput;
  size?: TokenLogoSize;
  className?: string;
}) {
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const address = token.native ? 'native' : (token.address ?? symbol).toLowerCase();
  const source = tokenIconCandidates(token).find(
    (candidate) => !failedSources.get(address)?.has(candidate)
  );
  return (
    <span
      className="inline-flex shrink-0"
      onErrorCapture={(event) => {
        if (!(event.target instanceof HTMLImageElement) || !source) return;
        const failures = failedSources.get(address) ?? new Set<string>();
        failures.add(source);
        failedSources.set(address, failures);
        refresh();
      }}
    >
      <TokenLogo
        key={source ?? 'monogram'}
        symbol={symbol.slice(0, 1)}
        src={source}
        size={size}
        className={className}
      />
    </span>
  );
}
