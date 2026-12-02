'use client';

/**
 * Swap result (page "result" of the swap-review sheet, reached by replace): progress, success, failure, fees and
 * timeout pictures from the swap journal, in the same sheet as the review: a 40 tone disc, the title, one summary
 * line, the facts and the hash with copy. A cold link without a swap of this session goes back to the swap tab.
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AlertTriangle, Check, ExternalLink, X } from 'lucide-react';
import {
  Button,
  ButtonPair,
  CopyButton,
  Dialog,
  IconButton,
  IconDisc,
  Notice,
  Spinner,
} from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { FactsGroup, shortHash, type Fact } from './FactsGroup';
import { fill } from './wording';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { getSwapNetwork } from '@/lib/swap/network';
import { isSwapReceiptResult, resolveSwapReceiptResult } from '@/components/swapReceiptResult';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { classifySwapError, describeSwapError, FUNDS } from './prettifyError';
import { SwapLegList } from './SwapLegList';
import { formatTokenAmount, quoteInAmount, trimDecimals } from './swapFormat';
import { MIN_PROGRESS_MS, progressCallout, swapResultPicture } from './swapResultPicture';
import { readSwapSession, useSwapSession } from './swapSession';

export function SwapResult() {
  const shell = useShell();
  const { t: catalog } = useLocale();
  const t = catalog.swap;
  const session = useSwapSession();
  const [settled, setSettled] = useState(false);
  const [verified, setVerified] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useShellHeader({ variant: 'sheet-root', hidden: true }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), MIN_PROGRESS_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const live = readSwapSession();
    if (live?.sessionSwap || live?.leaving || moved.current) return;
    moved.current = true;
    shell.replace({ name: 'swap' });
  }, [session, shell]);

  const execution = session?.execution;
  const intent = execution?.intent ?? null;
  const execError = execution?.execError ?? '';
  const errorKind = execError ? classifySwapError(execError) : null;
  const picture = swapResultPicture({
    executing: Boolean(execution?.executing || session?.signing),
    settled,
    hasIntent: Boolean(intent),
    progress: execution?.progress ?? null,
    errorKind,
    execError,
  });

  useEffect(() => {
    title.current?.focus();
  }, [picture]);

  // The received amount is the quote's estimate until the receipt confirms it.
  const intentId = intent?.id;
  useEffect(() => {
    if (picture !== 'success' || !intent) return;
    let live = true;
    try {
      resolveSwapReceiptResult(intent, getSwapNetwork().provider)
        .then((result) => {
          if (live && isSwapReceiptResult(result)) setVerified(trimDecimals(result.toAmount));
        })
        .catch(() => {
          // A native output or an unreadable receipt keeps the estimate.
        });
    } catch {
      // No swap network: the estimate stays.
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picture, intentId]);

  if (!session || !execution) {
    return <SheetBody picture="progress" title={t.swapping} callout="" titleRef={title} />;
  }

  const { actions } = session;
  const quote = intent?.quote ?? session.frozen?.quote ?? null;
  const pair = quote ? fill(t.pair, { from: quote.tokenIn.symbol, to: quote.tokenOut.symbol }) : '';
  const finish = () => actions.finish();
  const tryAgain = () => {
    actions.retry();
    shell.replace({ name: 'swap-review' });
  };

  if (picture === 'progress' || picture === 'none') {
    const approvalPending = Boolean(
      intent?.transactions.some((tx) => tx.kind === 'approval' && !tx.receipt) &&
        !intent?.transactions.some((tx) => tx.kind === 'swap')
    );
    return (
      <SheetBody
        picture="progress"
        title={t.swapping}
        titleRef={title}
        callout={progressCallout({
          approvalPending,
          progress: execution.progress,
          completedLegs: execution.completedLegs,
          expectedLegs: intent?.expectedLegs ?? 1,
          paySymbol: quote?.tokenIn.symbol ?? '',
          pair,
        })}
      />
    );
  }

  if (picture === 'success' && quote) {
    const hash = execution.txHash;
    const facts: Fact[] = [
      { label: t.youPaid, value: `${quoteInAmount(quote)} ${quote.tokenIn.symbol}` },
      verified
        ? { label: t.youReceived, value: `${verified} ${quote.tokenOut.symbol}`, tone: 'success' }
        : { label: t.estimated, value: `${quote.amountOutDisplay} ${quote.tokenOut.symbol}` },
      { label: t.route, value: quote.protocolLabel },
    ];
    if (hash)
      facts.push({
        label: t.transaction,
        value: shortHash(hash),
        mono: true,
        trailing: (
          <>
            <CopyButton
              value={hash}
              label={t.copyHash}
              glyph={16}
              onCopied={() => shell.toast({ title: catalog.common.copied })}
            />
            <IconButton
              label={t.viewOnExplorer}
              glyph={16}
              onClick={() => shell.openExplorer(`/tx/${hash}`)}
              className="text-pax-mid"
            >
              <ExternalLink aria-hidden="true" />
            </IconButton>
          </>
        ),
      });
    return (
      <>
        <SheetBody picture="success" title={t.complete} callout={pair} titleRef={title}>
          <FactsGroup className="mt-6" facts={facts} />
          {hash && (
            <Button
              variant="text"
              size="inline"
              className="mx-auto mt-2"
              onClick={() => shell.openSheet({ name: 'tx-detail', hash })}
            >
              {t.viewDetails}
            </Button>
          )}
        </SheetBody>
        <ShellPinnedActions>
          <Button onClick={finish}>{catalog.common.done}</Button>
        </ShellPinnedActions>
      </>
    );
  }

  if (picture === 'fees') {
    const remaining =
      session.paxBalanceRaw === null ? '—' : `${formatTokenAmount(session.paxBalanceRaw, 18)} PAX`;
    return (
      <>
        <SheetBody
          picture="fees"
          title={t.feesTitle}
          callout={`${t.feesLead} ${FUNDS.unmoved}`}
          titleRef={title}
        >
          <FactsGroup className="mt-6" facts={[{ label: t.remaining, value: remaining }]} />
        </SheetBody>
        <ShellPinnedActions>
          <ButtonPair>
            <Button variant="secondary" onClick={finish}>
              {catalog.common.close}
            </Button>
            <SwapFundingButton />
          </ButtonPair>
        </ShellPinnedActions>
      </>
    );
  }

  if (picture === 'timeout') {
    return (
      <>
        <SheetBody picture="timeout" title={t.stillWaiting} callout={pair} titleRef={title}>
          <Notice tone="warning" className="mt-6">
            {t.notConfirmedYet} {FUNDS.pending}
          </Notice>
          {intent && (
            <div className="mt-4">
              <SwapLegList intent={intent} />
            </div>
          )}
        </SheetBody>
        <ShellPinnedActions>
          <ButtonPair>
            <Button variant="secondary" onClick={finish}>
              {catalog.common.close}
            </Button>
            <Button
              loading={execution.executing}
              onClick={() => {
                execution.clearError();
                void execution.recover();
              }}
            >
              {t.checkStatus}
            </Button>
          </ButtonPair>
        </ShellPinnedActions>
      </>
    );
  }

  // Failure (destructive) or refusal (warning); either way the funds sentence says where the money is.
  const partial = execution.progress === 'partial';
  const stage = partial ? 'partial' : execution.progress === 'reverted' ? 'onchain' : 'before';
  const described = describeSwapError(
    execError || (partial ? 'Swap partially completed' : intent?.error || 'Swap failed'),
    stage
  );
  return (
    <>
      <SheetBody
        picture={described.tone === 'warning' ? 'refused' : 'failure'}
        title={described.title}
        callout={pair}
        titleRef={title}
      >
        <Notice tone={described.tone} className="mt-6">
          {described.reason} {described.funds}
        </Notice>
        {intent && (
          <div className="mt-4">
            <SwapLegList intent={intent} />
          </div>
        )}
      </SheetBody>
      <ShellPinnedActions>
        <ButtonPair>
          <Button variant="secondary" onClick={finish}>
            {catalog.common.close}
          </Button>
          {partial ? (
            <Button loading={execution.executing} onClick={() => void execution.recover()}>
              {t.checkStatus}
            </Button>
          ) : (
            <Button onClick={tryAgain}>{t.tryAgain}</Button>
          )}
        </ButtonPair>
      </ShellPinnedActions>
      <Dialog
        open={errorKind === 'ratelimit'}
        onClose={execution.clearError}
        title={t.rateLimitTitle}
        description={t.rateLimitText}
      >
        <ButtonPair vertical>
          <Button
            onClick={() => {
              execution.clearError();
              void execution.recover();
            }}
          >
            {catalog.common.retry}
          </Button>
          <Button variant="text" onClick={execution.clearError}>
            {catalog.common.close}
          </Button>
        </ButtonPair>
      </Dialog>
    </>
  );
}

const DISC = {
  progress: { role: 'accent', glyph: <Spinner size={20} /> },
  success: { role: 'success', glyph: <Check aria-hidden="true" className="size-5" /> },
  refused: { role: 'warning', glyph: <AlertTriangle aria-hidden="true" className="size-5" /> },
  failure: { role: 'danger', glyph: <X aria-hidden="true" className="size-5" /> },
  fees: { role: 'danger', glyph: <X aria-hidden="true" className="size-5" /> },
  timeout: { role: 'warning', glyph: <Spinner size={20} /> },
} as const;

/** 40 tone disc, title (17 while in progress, 22 at the result) and a 13 message line. */
function SheetBody({
  picture,
  title,
  callout,
  titleRef,
  children,
}: {
  picture: keyof typeof DISC;
  title: string;
  callout: string;
  titleRef: RefObject<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const disc = DISC[picture];
  const busy = picture === 'progress' || picture === 'timeout';
  return (
    <div
      className="flex flex-col px-4 pb-6 pt-8"
      aria-live="polite"
      aria-busy={picture === 'progress' || undefined}
    >
      <div className="flex flex-col items-center text-center">
        <IconDisc role={disc.role} size={40}>
          {disc.glyph}
        </IconDisc>
        <h2
          ref={titleRef}
          tabIndex={-1}
          className={cn(
            'mt-4 text-pax-off-white outline-none',
            busy ? TYPE.bodyStrong : TYPE.title3
          )}
        >
          {title}
        </h2>
        {callout && <p className="mt-1 text-size-13 font-normal text-pax-subtle">{callout}</p>}
      </div>
      {children}
    </div>
  );
}

export function SwapFundingButton() {
  const shell = useShell();
  const t = useLocale().t.swap;
  return <Button onClick={() => shell.openSheet({ name: 'receive' })}>{t.getPax}</Button>;
}
