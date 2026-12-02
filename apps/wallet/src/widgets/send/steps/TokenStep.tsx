'use client';

/** Root page of the send sheet: choose the token to send. It runs the flow's hooks for every page. */
import { useEffect, useState } from 'react';
import type { ShellRoute } from '@/domains/shell';
import { ListGroup, ListRow, Notice, RowCardSkeleton, SearchField, TokenLogo } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { useShellHeader } from '@/widgets/shell/useShell';
import { CHAIN_MISMATCH, useSendFlowRoot } from '../SendFlowProvider';
import { fiatValue, fill, filterTokens, tokenKey } from '../sendEntry';

type SendRoute = Extract<ShellRoute, { name: 'send' }>;

/** Search shows above this many tokens. */
const SEARCH_FROM = 5;

export function TokenStep({ route }: { route: ShellRoute }) {
  const flow = useSendFlowRoot(route as SendRoute);
  const { t, formatCurrency, formatNumber } = useLocale();
  const { tokens, tokensLoading } = flow.state;
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  useShellHeader({ variant: 'sheet-root', title: t.send.title }, [t.send.title]);

  const shown = filterTokens(tokens, debounced);
  const mismatch = flow.chainMismatch ? fill(t.send.chainMismatch, { id: flow.chainMismatch }) : '';
  return (
    <div data-send-step="token" className="flex flex-col gap-4 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0">
      {mismatch && <Notice tone="warning">{mismatch}</Notice>}
      {flow.notice && flow.notice !== CHAIN_MISMATCH && <Notice tone="error">{flow.notice}</Notice>}
      {tokens.length > SEARCH_FROM && (
        <SearchField
          variant="sheet"
          value={query}
          onValueChange={setQuery}
          label={t.send.searchTokens}
          placeholder={t.send.searchTokens}
        />
      )}
      {tokensLoading ? (
        <div aria-busy="true" aria-label={t.send.loadingTokens} className="flex flex-col gap-px overflow-hidden rounded-16">
          {[0, 1, 2, 3].map((index) => (
            <RowCardSkeleton key={index} logo={40} />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className={cn('py-10 text-center text-pax-secondary', TYPE.callout)}>{t.send.emptyTokens}</p>
      ) : (
        <ListGroup role="radiogroup" label={t.send.title}>
          {shown.map((token) => {
            const value = fiatValue(token.balance, token.priceUsd);
            const fiat =
              value === null
                ? null
                : value > 0 && value < 0.01
                  ? '<$0.01'
                  : value >= 1e9
                    ? formatNumber(value, { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 })
                    : formatCurrency(value);
            const selected = flow.state.selectedToken ? tokenKey(flow.state.selectedToken) === tokenKey(token) : false;
            return (
              <div key={tokenKey(token)} data-token={tokenKey(token)} className="contents">
                <ListRow
                  className="bg-pax-raised-card"
                  kind="tick"
                  size={72}
                  checked={selected}
                  leading={<TokenLogo symbol={token.symbol} token={{ native: !token.address, address: token.address, icon_url: token.iconUrl }} size={40} />}
                  title={token.name}
                  sub={
                    <span className="tabular-nums">
                      {`${token.balance} ${token.symbol}`}
                      {fiat ? ` · ${fiat}` : ''}
                    </span>
                  }
                  onClick={() => flow.chooseToken(token)}
                />
              </div>
            );
          })}
        </ListGroup>
      )}
    </div>
  );
}
