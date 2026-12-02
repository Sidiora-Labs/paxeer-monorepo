'use client';

/**
 * The swap form: pay card, flip disc, receive card, the notice slot and the quote group. Shell-free: the caller
 * opens the sheets and owns the main button. On the desktop (`desktop:` variants) the cards are the card's legs
 * (radius 16, padding 16, rows 32 / 44 / 28), the flip is the 40 seam switch in a 4 px ring and the quote group is
 * the 40 quote line.
 */
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { AlertCircle, ArrowUpDown, ChevronDown } from 'lucide-react';
import NumberFlow from '@number-flow/react';
import type { SwapToken } from '@/lib/swap';
import { usePaxPriceQuery } from '@/lib/queries';
import { useWalletState } from '@/providers/WalletProvider';
import { Notice, Skeleton, TokenLogo } from '@/components/ui';
import { FOCUS, TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { fill } from './wording';
import { useAmountFit } from './amountFit';
import { QuoteRows } from './QuoteRows';
import { impactLevel, NO_ROUTE_MESSAGE, SWAP_FORM_WORDS } from './swapButtonState';
import { fiatText, fiatValue, formatTokenAmount, percentText, quoteOutAmount } from './swapFormat';
import type { InfoTopic } from './swapSession';
import { useSwapBalances } from './useSwapBalances';
import type { UseSwapQuotesResult } from './useSwapQuotes';
import { parseAmountToWei, supportedTokenDecimals } from './util';

export interface SwapFormProps {
  quotes: UseSwapQuotesResult;
  fromToken: SwapToken;
  toToken: SwapToken;
  fromAmount: string;
  slippageBps: number;
  onFromTokenChange: (token: SwapToken) => void;
  onToTokenChange: (token: SwapToken) => void;
  onFromAmountChange: (amount: string) => void;
  onFlip: () => void;
  /** Opens the token chooser for a side. */
  onChooseToken?: (side: 'pay' | 'receive') => void;
  onSlippage?: () => void;
  onInfo?: (topic: InfoTopic) => void;
  rateInverted?: boolean;
  onToggleRate?: () => void;
  onAmountFocusChange?: (focused: boolean) => void;
  amountShortcuts?: ReactNode;
  /** Recovery notice and leg list; when given it takes the notice slot above the pay card. */
  recovery?: ReactNode;
  /** The preflight's first error, shown under the quote group. */
  errorLine?: string;
  online?: boolean;
  /** Desktop card: the quote line as a `<details>` instead of the row group. */
  desktop?: boolean;
}

function TokenButton({
  token,
  label,
  onClick,
}: {
  token: SwapToken;
  label: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'order-last flex min-h-chip max-w-1/2 shrink-0 items-center gap-2 rounded-full bg-pax-control pl-2 pr-3 active:bg-pax-pressed',
        FOCUS
      )}
    >
      <TokenLogo
        symbol={token.symbol}
        src={rewriteLogoUrl(token.iconUrl)}
        size={40}
        ring="card"
        className="size-icon-28"
      />
      <span className={cn('min-w-0 truncate text-pax-light', TYPE.bodyStrong)}>{token.symbol}</span>
      <ChevronDown aria-hidden="true" className="size-icon-sm shrink-0 text-pax-subtle" />
    </button>
  );
}

/** Amount cell (116): label row, amount row with the token chip (44), fiat and balance row. */
function FieldCard({
  children,
  label,
  onFocusChange,
}: {
  children: ReactNode;
  label: string;
  onFocusChange?: (focused: boolean) => void;
}) {
  return (
    <section
      aria-label={label}
      data-ui="amount-cell"
      onFocus={() => onFocusChange?.(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          onFocusChange?.(false);
      }}
      className={cn(
        'flex min-h-amount-cell w-full flex-col justify-between rounded-card bg-pax-card px-4 py-3',
        // The cell carries the focus stroke for its field; the field itself draws no box of its own.
        'has-[input:focus-visible]:shadow-[inset_0_0_0_var(--size-focus-ring)_var(--color-text-primary)]',
        'desktop:h-auto desktop:justify-start desktop:rounded-16 desktop:bg-pax-surface desktop:p-4'
      )}
    >
      {children}
    </section>
  );
}

/** The amount text at its measured fit (36 down to 13, never cut). */
function FitAmount({
  text,
  children,
  className,
}: {
  text: string;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const step = useAmountFit(ref, text);
  return (
    <div
      ref={ref}
      data-fit={step}
      className={cn(
        'relative min-w-0 flex-1 overflow-hidden whitespace-nowrap font-semibold tracking-amount tabular-nums',
        step,
        className
      )}
    >
      {children}
    </div>
  );
}

export function SwapForm(props: SwapFormProps) {
  const {
    quotes,
    fromToken,
    toToken,
    fromAmount,
    slippageBps,
    onFromAmountChange,
    onFlip,
    onChooseToken,
    onSlippage,
    onInfo,
    rateInverted = false,
    onToggleRate,
    onAmountFocusChange,
    amountShortcuts,
    recovery,
    errorLine,
    online = true,
    desktop = false,
  } = props;
  const { activeAccount } = useWalletState();
  const balances = useSwapBalances(activeAccount?.address, fromToken, toToken);
  const { data: paxPrice } = usePaxPriceQuery();
  const [turns, setTurns] = useState(0);
  const { t: catalog } = useLocale();
  const t = catalog.swap;
  const tc = catalog.common;

  const amountNumber = Number.parseFloat(fromAmount || '0') || 0;
  const hasAmount = amountNumber > 0;
  const unsupported = supportedTokenDecimals(toToken.decimals) === null;
  const overBalance = (() => {
    if (!hasAmount || balances.fromBalanceRaw === null || balances.fromBalanceRaw === undefined)
      return false;
    const wei = parseAmountToWei(fromAmount, fromToken.decimals);
    return wei ? BigInt(wei) > balances.fromBalanceRaw : false;
  })();
  const quote = quotes.bestQuote;
  const out = quoteOutAmount(quote);
  const noRoute = hasAmount && !quotes.quoting && quotes.quoteError === NO_ROUTE_MESSAGE;
  const quoteFailed = hasAmount && !quotes.quoting && !!quotes.quoteError && !noRoute;
  const price = paxPrice?.latest;
  const payFiat =
    fiatValue(fromToken, amountNumber, price) ??
    (quote && toToken.isStablecoin ? out : quote ? fiatValue(toToken, out, price) : null);
  const receiveFiat = quote ? (fiatValue(toToken, out, price) ?? payFiat) : null;
  const toHeld = balances.toBalance && balances.toBalance !== '0' ? balances.toBalance : null;
  const level = impactLevel(quote?.priceImpact);
  const showQuoteGroup =
    online && hasAmount && !unsupported && !noRoute && !quoteFailed && (quotes.quoting || !!quote);

  const onInput = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value.replace(',', '.');
    if (value !== '' && !/^[0-9]*\.?[0-9]*$/.test(value)) return;
    onFromAmountChange(value);
  };

  const notice = unsupported ? (
    <Notice tone="info">{t.unsupportedToken}</Notice>
  ) : noRoute ? (
    <Notice
      tone="info"
      action={
        onChooseToken
          ? { label: t.changeToken, onClick: () => onChooseToken('receive') }
          : undefined
      }
    >
      {t.noRoutePair}
    </Notice>
  ) : quoteFailed ? (
    <Notice
      tone="warning"
      title={t.quoteUnavailable}
      action={{ label: tc.retry, onClick: quotes.refresh }}
    >
      {SWAP_FORM_WORDS.quoteFailed}
    </Notice>
  ) : quote && level === 'danger' ? (
    <Notice tone="error" title={t.impactVeryHigh}>
      {fill(t.impactBody, { percent: percentText(quote.priceImpact) })}
    </Notice>
  ) : quote && level === 'warning' ? (
    <Notice tone="warning" title={t.impactHigh}>
      {fill(t.impactBody, { percent: percentText(quote.priceImpact) })}
    </Notice>
  ) : null;

  const seconds = quotes.quoteSecondsLeft;
  const footnote = quote ? (
    <button
      type="button"
      aria-label={t.refreshQuote}
      aria-busy={quotes.status === 'refreshing' || undefined}
      disabled={quotes.status === 'refreshing'}
      onClick={quotes.refresh}
      className={cn(
        '-my-3 inline-flex min-h-11 items-center text-pax-accent disabled:text-pax-mid',
        TYPE.rowSubStrong,
        FOCUS
      )}
    >
      {quotes.status === 'refreshing'
        ? SWAP_FORM_WORDS.updating
        : seconds <= 10
          ? t.refreshQuote
          : fill(t.quoteRefreshesIn, { seconds: String(seconds) })}
    </button>
  ) : null;

  return (
    <div className="flex w-full flex-col">
      {recovery && <div className="mb-6">{recovery}</div>}
      <div className="flex flex-col">
        <FieldCard label={t.from} onFocusChange={onAmountFocusChange}>
          {/* The balance sits on the label row, away from the switch on the seam below the cell. */}
          <div
            className={cn(
              'flex h-5 items-center justify-between gap-3 desktop:h-control-sm',
              TYPE.rowSub
            )}
          >
            <span aria-hidden="true" className="shrink-0 text-pax-subtle">
              {t.from}
            </span>
            {balances.fromBalanceRaw !== null && balances.fromBalanceRaw !== undefined ? (
              <span
                className={cn(
                  '-my-3 min-h-11 min-w-0 truncate text-end tabular-nums text-pax-subtle disabled:text-pax-mid-dark',
                  FOCUS
                )}
              >
                {fill(t.balance, {
                  amount: formatTokenAmount(balances.fromBalanceRaw, fromToken.decimals),
                  symbol: fromToken.symbol,
                })}
              </span>
            ) : balances.loading ? (
              <Skeleton tone="card" className="h-3 w-24" />
            ) : null}
          </div>
          <div className="flex h-11 items-center gap-3">
            <TokenButton
              token={fromToken}
              label={t.selectPayToken}
              onClick={() => onChooseToken?.('pay')}
            />
            <FitAmount text={fromAmount || '0'}>
              <input
                id="pax-swap-amount"
                type="text"
                name="swap-amount"
                inputMode="decimal"
                autoComplete="off"
                aria-label={t.amountToPay}
                placeholder="0"
                value={fromAmount}
                onChange={onInput}
                className="h-hit w-full bg-transparent text-pax-light caret-pax-accent outline-none placeholder:text-pax-mid"
              />
            </FitAmount>
          </div>
          <div className={cn('flex h-5 items-center desktop:h-control-xs', TYPE.rowSub)}>
            {overBalance ? (
              <span role="alert" className="truncate text-pax-error">
                {fill(t.insufficient, { symbol: fromToken.symbol })}
              </span>
            ) : (
              <span className="truncate tabular-nums text-pax-subtle">{fiatText(payFiat)}</span>
            )}
          </div>
          {amountShortcuts}
        </FieldCard>
        {/* The seam: a zero-high row between the cells (4 on the phone, 8 on the desktop card) carries the switch. */}
        <div className="pointer-events-none relative z-10 my-0.5 flex h-0 items-center justify-center desktop:my-1">
          <button
            type="button"
            aria-label={t.flip}
            data-ui="flip-disc"
            onClick={() => {
              setTurns((value) => value + 1);
              onFlip();
            }}
            className={cn(
              'pointer-events-auto flex size-flip items-center justify-center rounded-full bg-pax-control text-pax-light shadow-float active:bg-pax-pressed',
              'desktop:lg:size-control-md desktop:shadow-none desktop:ring-4 desktop:ring-pax-card',
              FOCUS
            )}
          >
            <ArrowUpDown
              aria-hidden="true"
              className="size-icon-md transition-transform duration-normal motion-reduce:transition-none"
              style={{ transform: `rotate(${turns * 180}deg)` }}
            />
          </button>
        </div>
        <FieldCard label={t.to}>
          <span
            aria-hidden="true"
            className={cn(
              'text-pax-subtle desktop:flex desktop:h-control-sm desktop:items-center',
              TYPE.rowSub
            )}
          >
            {t.to}
          </span>
          <div className="flex h-11 items-center gap-3">
            <TokenButton
              token={toToken}
              label={t.selectReceiveToken}
              onClick={() => onChooseToken?.('receive')}
            />
            <FitAmount
              text={quote && hasAmount ? quote.amountOutDisplay : '0'}
              className={quote && hasAmount ? 'text-pax-light' : 'text-pax-mid'}
            >
              <span
                aria-live="polite"
                aria-label={
                  quote
                    ? fill(t.youReceiveAmount, {
                        amount: quote.amountOutDisplay,
                        symbol: toToken.symbol,
                      })
                    : undefined
                }
              >
                {quotes.quoting && !quote && hasAmount ? (
                  <Skeleton tone="card" className="inline-block h-3 w-30" />
                ) : noRoute || quoteFailed ? (
                  '—'
                ) : quote && hasAmount ? (
                  <NumberFlow animated={false} value={out} format={{ maximumFractionDigits: 8 }} />
                ) : (
                  '0'
                )}
              </span>
            </FitAmount>
          </div>
          <div
            className={cn(
              'flex h-5 items-center justify-between gap-3 text-pax-subtle desktop:h-control-xs',
              TYPE.rowSub
            )}
          >
            <span className="truncate tabular-nums">{fiatText(receiveFiat)}</span>
            {toHeld && (
              <span className="shrink-0 truncate tabular-nums">
                {fill(t.balance, { amount: toHeld, symbol: toToken.symbol })}
              </span>
            )}
          </div>
        </FieldCard>
      </div>
      {notice && <div className="mt-6 desktop:mt-0 desktop:pt-2">{notice}</div>}
      {showQuoteGroup && (
        <div className="mt-6 desktop:mt-2">
          <QuoteRows
            details={desktop}
            quote={quote}
            quoting={quotes.quoting}
            slippageBps={slippageBps}
            rateInverted={rateInverted}
            onToggleRate={onToggleRate ?? (() => {})}
            onInfo={onInfo ?? (() => {})}
            onSlippage={onSlippage ?? (() => {})}
          />
          {footnote && <p className={cn('mt-2 px-4 text-pax-mid', TYPE.footnote)}>{footnote}</p>}
        </div>
      )}
      {errorLine && (
        <p
          role="alert"
          className={cn('mt-2 flex items-center gap-1.5 px-1 text-pax-error', TYPE.footnote)}
        >
          <AlertCircle aria-hidden="true" className="size-icon-sm shrink-0" />
          {errorLine}
        </p>
      )}
    </div>
  );
}
