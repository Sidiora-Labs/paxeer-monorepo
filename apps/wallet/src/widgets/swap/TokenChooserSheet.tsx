'use client';

/**
 * Token chooser (bottom sheet, overlay "token-chooser"), one component for both sides of the swap: search by
 * name, symbol or exact address, four popular chips that wrap, then one row group (rows of 56) with a tick on this
 * side's token. Picking the
 * other side's token flips the pair (the caller does that).
 */
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import {
  Chip,
  EmptyState,
  ListGroup,
  Notice,
  SearchField,
  Sheet,
  Skeleton,
  TokenLogo,
} from '@/components/ui';
import { Dialog as OverlayDialog } from '@/components/ui/overlay';
import { useInterface } from '@/theme/interface';
import { FOCUS_INSET, TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { TOKEN_SEARCH_EMPTY_MESSAGES } from '@/lib/locale/token-search-empty-messages';
import { fill } from './wording';
import { usePortfolioQuery } from '@/lib/queries';
import { SWAP_TOKENS, type SwapToken } from '@/lib/swap';
import { fiatText, formatTokenAmount } from './swapFormat';
import { SWAP_FORM_WORDS } from './swapButtonState';

export type ChooserSide = 'pay' | 'receive';

export function sameToken(a: SwapToken, b: SwapToken): boolean {
  return (
    a.address.toLowerCase() === b.address.toLowerCase() &&
    Boolean(a.isNative) === Boolean(b.isNative)
  );
}

function tag(
  token: SwapToken,
  t: { tagNative: string; tagStable: string; tagLaunchpad: string }
): string {
  if (token.isNative) return t.tagNative;
  if (token.isStablecoin) return t.tagStable;
  if (token.isLaunchpad) return t.tagLaunchpad;
  return '';
}

/** Filters by name or symbol (case-insensitive), or by an exact 0x address. */
export function filterTokens(tokens: readonly SwapToken[], query: string): SwapToken[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...tokens];
  if (/^0x[0-9a-f]{40}$/.test(q)) return tokens.filter((t) => t.address.toLowerCase() === q);
  return tokens.filter(
    (t) => t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q)
  );
}

interface Holding {
  amount: string;
  usd: number | null;
}

function useHoldings(address: string | undefined): Map<string, Holding> {
  const portfolio = usePortfolioQuery(address).data;
  return useMemo(() => {
    const map = new Map<string, Holding>();
    if (!portfolio) return map;
    const native = portfolio.native_balance;
    if (native?.balance_raw && native.balance_raw !== '0') {
      map.set('', {
        amount: formatTokenAmount(BigInt(native.balance_raw), 18),
        usd: native.value_usd ? Number(native.value_usd) : null,
      });
    }
    for (const h of portfolio.token_holdings ?? []) {
      const decimals = Number(h.decimals);
      if (!h.balance_raw || h.balance_raw === '0' || !Number.isInteger(decimals)) continue;
      try {
        map.set((h.contract_address || '').toLowerCase(), {
          amount: formatTokenAmount(BigInt(h.balance_raw), decimals),
          usd: h.value_usd ? Number(h.value_usd) : null,
        });
      } catch {
        // An unreadable holding shows without a balance.
      }
    }
    return map;
  }, [portfolio]);
}

function RowSkeleton() {
  return (
    <div aria-hidden="true" className="flex h-14 items-center gap-3 bg-pax-card px-4">
      <Skeleton className="size-10 shrink-0 rounded-full" />
      <span className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-3 w-[120px]" />
        <Skeleton className="h-3 w-16" />
      </span>
      <Skeleton className="h-3 w-16" />
    </div>
  );
}

export function TokenChooserSheet({
  open,
  side,
  tokens,
  loading,
  error,
  selected,
  account,
  online,
  onPick,
  onRetry,
  onClose,
}: {
  open: boolean;
  side: ChooserSide;
  tokens: readonly SwapToken[];
  loading: boolean;
  error: Error | null;
  selected: SwapToken;
  account: string | undefined;
  online: boolean;
  onPick: (token: SwapToken) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const holdings = useHoldings(account);
  const { t: catalog, locale } = useLocale();
  const t = catalog.swap;
  const desktop = useInterface() === 'desktop';

  useEffect(() => {
    if (!open) {
      setQuery('');
      setDebounced('');
    }
  }, [open]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const holdingOf = (token: SwapToken) =>
    holdings.get(token.isNative ? '' : token.address.toLowerCase()) ?? null;

  const list = useMemo(() => {
    const rows = filterTokens(tokens, debounced);
    if (side !== 'pay') return rows;
    const usd = (t: SwapToken) => holdings.get(t.isNative ? '' : t.address.toLowerCase())?.usd ?? 0;
    return rows.sort((a, b) => usd(b) - usd(a));
  }, [tokens, debounced, side, holdings]);

  const popular = useMemo(
    () => SWAP_TOKENS.filter((t) => !sameToken(t, selected)).slice(0, 4),
    [selected]
  );

  const showRows = !loading && list.length > 0;
  const hasQuery = debounced.trim().length > 0;
  const showEmpty = !loading && list.length === 0 && (hasQuery || !error);

  // Phone: the large bottom sheet, search and chips fixed, the list scrolls. Desktop: a 420 dialog, search focused.
  const body = (
    <div className={cn('flex flex-col', desktop ? 'gap-0' : 'h-full')}>
      <SearchField
        id="pax-swap-token-search"
        variant="header"
        label={t.searchTokens}
        placeholder={SWAP_FORM_WORDS.search}
        autoComplete="off"
        value={query}
        onValueChange={setQuery}
      />
      {side === 'receive' && (
        <div
          role="group"
          aria-label={t.popularTokens}
          className="mt-3 flex shrink-0 flex-wrap gap-2"
        >
          {popular.map((token) => (
            <Chip
              key={token.address || 'native'}
              leading={
                <TokenLogo
                  symbol={token.symbol}
                  src={rewriteLogoUrl(token.iconUrl)}
                  size={40}
                  className="!size-icon-md"
                />
              }
              onClick={() => onPick(token)}
            >
              {token.symbol}
            </Chip>
          ))}
        </div>
      )}
      <div
        className={cn('mt-4 pb-4', !desktop && 'min-h-0 flex-1 overflow-y-auto overscroll-contain')}
      >
        {error && (
          <div className="pb-3">
            <Notice
              tone="warning"
              action={online ? { label: catalog.common.retry, onClick: onRetry } : undefined}
            >
              {online
                ? side === 'pay'
                  ? SWAP_FORM_WORDS.heldTokensFailed
                  : SWAP_FORM_WORDS.moreTokensFailed
                : t.offline}
            </Notice>
          </div>
        )}
        {loading && (
          <div
            className="flex flex-col gap-px overflow-hidden rounded-16 bg-pax-surface"
            role="status"
            aria-label={t.loadingTokens}
          >
            {Array.from({ length: side === 'pay' ? 4 : 6 }, (_, i) => (
              <RowSkeleton key={i} />
            ))}
          </div>
        )}
        {showEmpty && (
          <div className="pt-8">
            <EmptyState
              icon="search"
              title={hasQuery ? TOKEN_SEARCH_EMPTY_MESSAGES[locale].noTokensFound : t.noTokens}
              subtitle={SWAP_FORM_WORDS.search}
              compact
            />
          </div>
        )}
        {showRows && (
          <ListGroup eyebrow={side === 'pay' ? t.yourTokens : t.allTokens}>
            {list.map((token) => {
              const held = holdingOf(token);
              const isSelected = sameToken(token, selected);
              const sub = [token.symbol, tag(token, t)].filter(Boolean).join(' · ');
              return (
                <button
                  key={`${token.address}-${token.symbol}`}
                  type="button"
                  aria-label={fill(t.tokenRowLabel, {
                    name: token.name,
                    balance: held ? `${held.amount} ${token.symbol}` : '0',
                  })}
                  aria-current={isSelected || undefined}
                  onClick={() => onPick(token)}
                  className={cn(
                    'flex min-h-row w-full items-center gap-3 bg-pax-card px-4 text-left active:bg-pax-control',
                    FOCUS_INSET
                  )}
                >
                  <TokenLogo
                    symbol={token.symbol}
                    src={rewriteLogoUrl(token.iconUrl)}
                    size={40}
                    ring="card"
                  />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-pax-light', TYPE.bodyStrong)}>
                      {token.name}
                    </span>
                    <span className={cn('block truncate text-pax-subtle', TYPE.rowSub)}>{sub}</span>
                  </span>
                  {held && (
                    <span className="min-w-0 max-w-1/2 text-right">
                      <span
                        className={cn('block truncate tabular-nums text-pax-subtle', TYPE.rowSub)}
                      >
                        {held.amount}
                      </span>
                      {held.usd !== null && (
                        <span
                          className={cn('block truncate tabular-nums text-pax-mid', TYPE.footnote)}
                        >
                          {fiatText(held.usd)}
                        </span>
                      )}
                    </span>
                  )}
                  {isSelected && (
                    <Check aria-hidden="true" className="size-5 shrink-0 text-pax-accent" />
                  )}
                </button>
              );
            })}
          </ListGroup>
        )}
      </div>
    </div>
  );
  if (desktop)
    return (
      <OverlayDialog
        open={open}
        onClose={onClose}
        title={side === 'pay' ? t.selectPayToken : t.selectReceiveToken}
        width={420}
        labels={{ close: t.closeChooser }}
      >
        {body}
      </OverlayDialog>
    );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={side === 'pay' ? t.from : t.to}
      closeLabel={t.closeChooser}
      size="large"
    >
      {body}
    </Sheet>
  );
}
