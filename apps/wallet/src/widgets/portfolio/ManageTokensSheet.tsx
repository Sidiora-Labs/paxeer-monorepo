'use client';

/**
 * Manage tokens: hide small balances and hide or show single tokens, as inset row groups with
 * switches. The phone shows it in the shell's sheet (search in the header); the desktop in a
 * 320 popover from the token card's header, or a 420 dialog when opened by its address.
 * Every switch persists at once through the filter repository; no Apply step.
 */

import { useState, type KeyboardEvent } from 'react';
import { useWalletState } from '@/providers/WalletProvider';
import { usePortfolioQuery } from '@/lib/queries';
import { SearchField } from '@/components/ui/controls';
import { PortfolioTokenLogo } from './PortfolioTokenLogo';
import { Switch } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { holdingBalance } from './holdingBalance';
import { cellFigure } from './figures';
import type { PortfolioHolding } from './holdingTypes';
import { TokenFiltersScope } from './TokenFiltersScope';
import { RegionMessage, SkeletonRows } from './states';
import { fill, usePortfolioWords } from './words';

/** A balance on a row's sub line: compacted (K, M, B, T or an exponent), never ended with "…". */
function subLineBalance(text: string): string {
  return cellFigure(text, Number(text.replace(/,/g, '')), '', 10);
}

export function matchesTokenQuery(holding: PortfolioHolding, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    (holding.name ?? '').toLowerCase().startsWith(q) ||
    (holding.symbol ?? '').toLowerCase().startsWith(q) ||
    (holding.contract_address ?? '').toLowerCase().includes(q)
  );
}

export interface ManageTokensSheetProps {
  /**
   * Query of the search pinned in the sheet header. When given, the sheet draws
   * no search field of its own; without it the sheet keeps a local field.
   */
  query?: string;
}

export function ManageTokensSheet({ query: headerQuery }: ManageTokensSheetProps = {}) {
  const { activeAccount } = useWalletState();
  const portfolioQuery = usePortfolioQuery(activeAccount?.address);
  const [localQuery, setLocalQuery] = useState('');
  const query = headerQuery ?? localQuery;
  const holdings: PortfolioHolding[] = portfolioQuery.data?.token_holdings ?? [];
  const matches = holdings.filter((holding) => matchesTokenQuery(holding, query));
  const searching = query.trim().length > 0;
  const w = usePortfolioWords();

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // First Escape clears the query; with an empty field the shell's Escape closes the sheet.
    if (event.key === 'Escape' && localQuery) {
      event.preventDefault();
      setLocalQuery('');
    }
  };

  return (
    <TokenFiltersScope>
      {(filters) => (
        <div className="px-4 desktop:px-3 desktop:py-3">
          {headerQuery === undefined && (
            <div className="pb-4 pt-4 desktop:pt-0">
              <SearchField
                variant="sheet"
                label={w.searchTokens}
                placeholder={w.searchTokens}
                value={localQuery}
                onValueChange={setLocalQuery}
                onKeyDown={onSearchKey}
              />
            </div>
          )}
          {portfolioQuery.isPending ? (
            <div aria-label={w.tokens} className="overflow-hidden rounded-card bg-pax-raised-card">
              <SkeletonRows count={4} />
            </div>
          ) : portfolioQuery.isError && !portfolioQuery.data ? (
            <div className="overflow-hidden rounded-card bg-pax-raised-card">
              <RegionMessage
                tone="unavailable"
                text={w.tokensFailed}
                action={{ label: w.tryAgain, onPress: () => void portfolioQuery.refetch() }}
              />
            </div>
          ) : (
            <>
              {!searching && (
                <ul className="overflow-hidden rounded-card bg-pax-raised-card">
                  <li className="flex min-h-row items-center px-4">
                    <Switch
                      label={w.hideDust}
                      checked={filters.hideDust}
                      onCheckedChange={() => filters.toggleHideDust()}
                    />
                  </li>
                </ul>
              )}
              {holdings.length === 0 ? (
                <RegionMessage text={w.noTokensToManage} className="mt-4" />
              ) : matches.length === 0 ? (
                <RegionMessage text={w.noMatchingTokens} className="mt-2" />
              ) : (
                <>
                  {!searching && (
                    <h3 className="mb-2 mt-6 px-4 text-footnote text-pax-secondary">{w.tokens}</h3>
                  )}
                  <ul
                    aria-label={w.tokenVisibility}
                    className={cn(
                      'overflow-hidden rounded-card bg-pax-raised-card',
                      searching && 'mt-0'
                    )}
                  >
                    {matches.map((holding, index) => {
                      const address = (holding.contract_address ?? '').toLowerCase();
                      const symbol = holding.symbol ?? '???';
                      const shown = !filters.hiddenTokens.has(address);
                      const toggle = () => filters.toggleTokenVisibility(address);
                      return (
                        <li
                          key={address || holding.name || symbol}
                          data-token-id={address}
                          className="flex min-h-row items-start gap-3 py-2 ps-4"
                        >
                          <PortfolioTokenLogo
                            symbol={symbol}
                            token={{ address, icon_url: holding.icon_url }}
                            size={40}
                          />
                          <span
                            className={cn(
                              'flex min-w-0 flex-1 items-start gap-3 self-stretch pe-4',
                              index > 0 && 'shadow-[inset_0_1px_0_var(--color-border-separator)]'
                            )}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block line-clamp-2 break-words text-body font-medium text-pax-primary">
                                {holding.name ?? 'Unknown'}
                              </span>
                              <span className="flex min-w-0 flex-wrap gap-1 text-footnote tabular-nums text-pax-secondary">
                                <span className="min-w-0 break-words">
                                  {subLineBalance(holdingBalance(holding, w.amountUnavailable))}
                                </span>{' '}
                                <span className="min-w-0 truncate">{symbol}</span>
                              </span>
                            </span>
                            <Switch
                              hideLabel
                              label={fill(w.showToken, { symbol })}
                              checked={shown}
                              onCheckedChange={toggle}
                            />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </>
          )}
          <div
            aria-hidden="true"
            className="h-[calc(var(--safe-area-bottom)+var(--space-4))] desktop:hidden"
          />
        </div>
      )}
    </TokenFiltersScope>
  );
}
