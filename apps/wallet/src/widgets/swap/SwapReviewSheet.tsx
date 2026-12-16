'use client';

/**
 * Swap review (page sheet "swap-review", root page). It reads the frozen quote the swap tab publishes; a cold link
 * without one goes back to the swap tab. Signing goes through the swap signing adapter (see swap-signing-adapter.ts).
 */
import { SwapBuildStaleError } from '@/lib/swap/build';
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeftRight, X } from 'lucide-react';
import {
  Button,
  ButtonPair,
  Checkbox,
  IconButton,
  Notice,
  SheetHeader,
  Skeleton,
  TokenLogo,
} from '@/components/ui';
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { useLocale } from '@/providers/LocaleProvider';
import { getSlippageMessages } from '@/lib/locale/slippage-messages';
import { HIGH_SWAP_SLIPPAGE_BPS } from '@/lib/txValidation';
import { FactsGroup, type Fact } from './FactsGroup';
import { fill, SWAP_REVIEW_WORDS } from './wording';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useInterface } from '@/theme/interface';
import { classifySwapError, describeSwapError } from './prettifyError';
import { formatSlippage, impactLevel } from './swapButtonState';
import {
  formatTokenAmount,
  fiatText,
  fiatValue,
  percentText,
  quoteInAmount,
  quoteOutAmount,
  rateText,
} from './swapFormat';
import { readSwapSession, useSwapSession } from './swapSession';
import { minReceived } from './util';
import {
  canConfirmSwapApproval,
  useSwapApprovalRequirement,
  type SwapApprovalRequirement,
} from './useSwapQuoteSelection';

export function SwapReviewSheet() {
  const shell = useShell();
  const session = useSwapSession();
  const [consent, setConsent] = useState(false);
  const [stale, setStale] = useState('');
  const moved = useRef(false);
  const { t: catalog, locale } = useLocale();
  const t = catalog.swap;
  const wasSigning = useRef(false);
  // Desktop: a 420 alertdialog, which carries no close control (Cancel closes it).
  const desktop = useInterface() === 'desktop';

  // The desktop alertdialog draws this title as its heading; the phone sheet draws its own header.
  useShellHeader({ variant: 'sheet-root', hidden: true, title: t.reviewTitle }, [t.reviewTitle]);

  // Cold link or a lost quote: back to the swap tab. Read live, so a render from before the publish never redirects.
  useEffect(() => {
    const live = readSwapSession();
    if (live?.frozen || live?.leaving || live?.refreezing || moved.current) return;
    moved.current = true;
    shell.replace({ name: 'swap' });
  }, [session, shell]);

  // A broadcast intent, or a signing that ended in a classified error, moves to the result page.
  const signing = session?.signing ?? false;
  const intent = session?.execution.intent ?? null;
  const execError = session?.execution.execError ?? '';
  useEffect(() => {
    if (moved.current) return;
    const ended = wasSigning.current && !signing;
    wasSigning.current = signing;
    if (ended && (intent || classifySwapError(execError))) {
      moved.current = true;
      shell.replace({ name: 'swap-review', page: 'result' });
    }
  }, [signing, intent, execError, shell]);

  const frozen = session?.frozen ?? null;
  const {
    requirement,
    retry: retryApproval,
    build,
    error: buildError,
  } = useSwapApprovalRequirement(frozen);
  const quote = frozen?.quote ?? null;
  const level = impactLevel(quote?.priceImpact);
  useEffect(() => setConsent(false), [quote]);

  if (!session || !frozen || !quote) {
    return (
      <div className="flex flex-col">
        {!desktop && <SheetHeader title={t.reviewTitle} />}
        <div className="flex flex-col gap-3 px-4 pt-2" role="status" aria-label={t.loadingQuote}>
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <Skeleton className="h-6 w-40" />
          </div>
          <Skeleton className="h-[176px] w-full rounded-16" />
        </div>
      </div>
    );
  }

  const { actions, online, refreezing } = session;
  const veryHighSlippage = frozen.slippageBps > HIGH_SWAP_SLIPPAGE_BPS;
  const expired = !session.approval && !signing;
  const payAmount = quoteInAmount(quote);
  const payFiat = fiatValue(quote.tokenIn, Number.parseFloat(payAmount), session.paxPrice);
  let minimum = '—';
  try {
    minimum = `${minReceived(quote, frozen.slippageBps, quote.tokenOut.decimals)} ${quote.tokenOut.symbol}`;
  } catch {
    minimum = '—';
  }
  const price: Fact[] = [
    {
      label: t.rate,
      value: rateText(quote, session.rateInverted),
      trailing: (
        <IconButton
          label={t.invertRate}
          glyph={16}
          onClick={actions.toggleRate}
          className="text-pax-mid"
        >
          <ArrowLeftRight aria-hidden="true" />
        </IconButton>
      ),
    },
    {
      label: t.priceImpact,
      value: percentText(quote.priceImpact),
      tone: level === 'danger' ? 'danger' : level === 'warning' ? 'warning' : undefined,
      info: { label: t.aboutImpact, onClick: () => actions.openInfo('impact') },
    },
    {
      label: t.minimumReceived,
      value: minimum,
      info: { label: t.aboutMinimum, onClick: () => actions.openInfo('minimum') },
    },
  ];
  const details: Fact[] = [
    {
      label: t.fee,
      value: percentText(quote.feeBps / 100),
      info: { label: t.aboutFee, onClick: () => actions.openInfo('fee') },
    },
    {
      label: t.slippage,
      value: `${formatSlippage(frozen.slippageBps)}%`,
      tone: veryHighSlippage ? 'danger' : undefined,
      info: { label: t.aboutSlippage, onClick: () => actions.openInfo('slippage') },
    },
    { label: t.route, value: quote.protocolLabel },
    { label: t.network, value: 'Paxeer' },
  ];

  const inlineError =
    execError && !classifySwapError(execError) ? describeSwapError(execError) : null;
  const errorLine = !online ? t.offline : '';
  const approvalReady = canConfirmSwapApproval(requirement);
  const confirmDisabled =
    !build ||
    !online ||
    expired ||
    refreezing ||
    !approvalReady ||
    (level === 'danger' && !consent);

  return (
    <div className="flex flex-col">
      {!desktop && (
        <SheetHeader
          title={t.reviewTitle}
          leading={
            desktop ? undefined : (
              <IconButton
                label={catalog.common.close}
                disabled={signing}
                onClick={actions.cancel}
                className="text-pax-light disabled:text-pax-mid-dark"
              >
                <X aria-hidden="true" />
              </IconButton>
            )
          }
        />
      )}
      <div className="flex flex-col gap-4 px-4 pb-6">
        <div className="flex items-center gap-3 pt-2">
          <TokenLogo
            symbol={quote.tokenOut.symbol}
            src={rewriteLogoUrl(quote.tokenOut.iconUrl)}
            size={40}
          />
          <div className="min-w-0 flex-1">
            <p className={cn('truncate tabular-nums text-pax-off-white', TYPE.title3)}>
              {quote.amountOutDisplay} {quote.tokenOut.symbol}
            </p>
            <p className={cn('truncate tabular-nums text-pax-subtle', TYPE.rowSub)}>
              {fill(t.forAmount, {
                amount: `${payAmount} ${quote.tokenIn.symbol}`,
                fiat: fiatText(
                  payFiat ?? (quote.tokenOut.isStablecoin ? quoteOutAmount(quote) : null)
                ),
              })}
            </p>
          </div>
        </div>
        <FactsGroup title={t.priceGroup} facts={price} />
        <FactsGroup title={t.detailsGroup} facts={details} />
        <SwapApprovalDetails requirement={requirement} onRetry={retryApproval} />
        {build && (
          <ol aria-label="Transactions">
            {build.transactions.map((entry, index) => (
              <li key={index}>
                {index + 1}.{' '}
                {entry.kind === 'approval'
                  ? `Approval: ${entry.token} to ${entry.spender}`
                  : 'Swap'}
              </li>
            ))}
          </ol>
        )}
        {(buildError || stale) && <Notice tone="warning">{buildError || stale}</Notice>}
        {level === 'danger' ? (
          <Notice tone="error" title={t.impactVeryHigh}>
            {fill(t.impactBody, { percent: percentText(quote.priceImpact) })}
          </Notice>
        ) : level === 'warning' ? (
          <Notice tone="warning" title={t.impactHigh}>
            {fill(t.impactBody, { percent: percentText(quote.priceImpact) })}
          </Notice>
        ) : null}
        {inlineError && (
          <Notice tone={inlineError.tone} title={inlineError.title}>
            {inlineError.reason}
          </Notice>
        )}
        {level === 'danger' && (
          <Checkbox checked={consent} onCheckedChange={setConsent}>
            {t.impactConsent}
          </Checkbox>
        )}
        {errorLine && (
          <p
            role="alert"
            className={cn('flex items-center gap-1.5 px-1 text-pax-error', TYPE.footnote)}
          >
            <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
            {errorLine}
          </p>
        )}
      </div>
      <ShellPinnedActions
        footnote={expired ? t.quoteExpired : undefined}
        accessory={
          veryHighSlippage && (
            <Notice tone="error">
              {fill(getSlippageMessages(locale).veryHigh, {
                percent: formatSlippage(frozen.slippageBps),
              })}
            </Notice>
          )
        }
      >
        {expired ? (
          <ButtonPair>
            <Button variant="secondary" onClick={actions.cancel}>
              {catalog.common.cancel}
            </Button>
            <Button
              loading={refreezing}
              disabled={!online || refreezing}
              onClick={actions.refreshQuote}
            >
              {t.refreshQuote}
            </Button>
          </ButtonPair>
        ) : (
          <ButtonPair destructive={level === 'danger'}>
            <Button variant="secondary" disabled={signing} onClick={actions.cancel}>
              {catalog.common.cancel}
            </Button>
            <Button
              id="swap-confirm-button"
              variant={level === 'danger' ? 'danger' : 'primary'}
              loading={signing}
              disabled={confirmDisabled || signing}
              onClick={() => {
                if (!build) return;
                void actions.confirm(build).catch((error: unknown) => {
                  if (error instanceof SwapBuildStaleError) {
                    setStale(
                      error.sentTransactions > 0
                        ? 'The approval is done. Review the updated swap before confirming again.'
                        : 'The swap changed. Review the updated transaction before confirming again.'
                    );
                    if (error.cause === 'expired' || error.cause === 'network')
                      actions.refreshQuote();
                    else retryApproval();
                  }
                });
              }}
            >
              {swapConfirmLabel(requirement, t.confirmSwap)}
            </Button>
          </ButtonPair>
        )}
      </ShellPinnedActions>
    </div>
  );
}

export function swapConfirmLabel(requirement: SwapApprovalRequirement, confirm: string): string {
  if (requirement.status === 'checking') return SWAP_REVIEW_WORDS.checkingApproval;
  if (requirement.status === 'unavailable') return SWAP_REVIEW_WORDS.approvalUnavailable;
  return requirement.status === 'required' ? SWAP_REVIEW_WORDS.approveAndSwap : confirm;
}

export function SwapApprovalDetails({
  requirement,
  onRetry,
}: {
  requirement: SwapApprovalRequirement;
  onRetry: () => void;
}) {
  if (requirement.status === 'not-required') return null;
  if (requirement.status === 'checking')
    return (
      <div role="status" aria-label={SWAP_REVIEW_WORDS.checkingApproval}>
        <Skeleton className="h-control w-full rounded-card" />
      </div>
    );
  if (requirement.status === 'unavailable')
    return (
      <Notice tone="error" title={SWAP_REVIEW_WORDS.approvalUnavailable}>
        {SWAP_REVIEW_WORDS.approvalReadFailed}
        <Button variant="text" onClick={onRetry}>
          {SWAP_REVIEW_WORDS.retryApproval}
        </Button>
      </Notice>
    );
  return (
    <div className="flex flex-col gap-4">
      <FactsGroup
        facts={[
          ...(requirement.spender ? [{ label: 'Spender', value: requirement.spender }] : []),
          {
            label: SWAP_REVIEW_WORDS.approval,
            value: (
              <span className="whitespace-normal break-words">
                {fill(SWAP_REVIEW_WORDS.approvalAmount, {
                  amount: requirement.unlimited
                    ? 'Unlimited'
                    : formatTokenAmount(
                        requirement.amount,
                        requirement.token.decimals,
                        requirement.token.decimals
                      ),
                  symbol: requirement.token.symbol,
                })}
              </span>
            ),
          },
        ]}
      />
      {!requirement.exact && (
        <Notice tone="warning">{SWAP_REVIEW_WORDS.exactApprovalUnavailable}</Notice>
      )}
    </div>
  );
}
