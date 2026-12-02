'use client';

/**
 * Page `result`: phase 3 of the send sheet. The sent transfer followed to its final state, or a send that failed
 * before a hash; each says what happened to the funds. On the desktop it is a state of the send card.
 */
import { useEffect } from 'react';
import { X } from 'lucide-react';
import { Button, ButtonPair, IconDisc, Notice, Spinner } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { TransferSuccess } from '@/components/TransferSuccess';
import { useLocale } from '@/providers/LocaleProvider';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useSendFlow } from '../SendFlowProvider';
import { recipientDisplay, shortAddress } from '../sendEntry';

function PinnedHost({ children }: { children: React.ReactNode }) {
  return <ShellPinnedActions>{children}</ShellPinnedActions>;
}

export function ResultStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const { t } = useLocale();
  const desktop = shell.interface === 'desktop';
  useShellHeader({ variant: 'sheet-pushed', hidden: true }, []);
  const transfer = flow?.state.form.transfer ?? null;
  const empty = flow !== null && flow.resolved && !transfer && !flow.failure;
  /* A result page without a transfer (a reload after Done) goes back to the token step. */
  useEffect(() => {
    if (empty) shell.pop();
  }, [empty, shell]);
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { form, selectedToken: token, activeAccount } = flow.state;

  if (transfer) {
    const symbol = token?.symbol ?? 'PAX';
    return (
      <TransferSuccess
        fromLabel={activeAccount ? recipientDisplay(activeAccount.address, activeAccount.name) : ''}
        fromAmount={transfer.amount}
        fromSymbol={symbol}
        toLabel={recipientDisplay(transfer.recipient, flow.recipientLabel)}
        transfer={transfer}
        submissionWarning={form.error || undefined}
        onDone={(terminal) => flow.finish(terminal)}
        onRetry={flow.retry}
        actionsHost={PinnedHost}
        iconSize={desktop ? 56 : 40}
        labels={{
          done: t.common.done,
          close: t.common.close,
          retry: t.send.tryAgain,
          copy: t.send.copyHash,
          explorer: t.send.viewInExplorer,
          explorerLink: t.send.viewInExplorer,
          from: t.send.from,
          to: t.send.to,
          amount: t.send.amountLabel,
          titles: {
            submitted: t.send.resultSubmitted,
            pending: t.send.resultPending,
            unknown: t.send.resultUnknown,
            replaced: t.send.resultReplaced,
            reverted: t.send.resultReverted,
            included: t.send.resultIncluded,
            receipted: t.send.resultIncluded,
            completed: t.send.sendCompleted,
          },
          funds: {
            submitted: t.send.fundsSubmitted,
            pending: t.send.fundsSubmitted,
            receipted: t.send.fundsSubmitted,
            included: t.send.fundsSubmitted,
            unknown: t.send.fundsUnknown,
            replaced: t.send.fundsReplaced,
            reverted: t.send.fundsReverted,
            completed: t.send.fundsCompleted,
          },
        }}
      />
    );
  }
  if (!flow.failure) return <Spinner size={32} className="mx-auto mt-10" />;
  return (
    <div data-send-step="failed" className="flex flex-col items-center gap-4 px-4 pb-6 pt-6 desktop:px-0 desktop:pt-0">
      <IconDisc role="danger" size={desktop ? 56 : 40}>
        <X aria-hidden="true" />
      </IconDisc>
      <h2 className={cn('text-center text-pax-strong', TYPE.headline)}>{t.send.failedTitle}</h2>
      <p className={cn('-mt-2 text-center text-pax-secondary', TYPE.rowSub)}>{t.send.fundsNotSent}</p>
      <p className={cn('text-center text-pax-primary tabular-nums', TYPE.rowSubStrong)}>
        {`${form.amount} ${token?.symbol ?? ''} · `}
        <span className="font-mono">{shortAddress(form.to)}</span>
      </p>
      <Notice tone="error" className="w-full">
        {flow.failure}
      </Notice>
      <ShellPinnedActions>
        <ButtonPair>
          <Button variant="secondary" size="block" onClick={() => flow.finish(false)}>
            {t.common.close}
          </Button>
          <Button variant="primary" size="block" onClick={flow.retry}>
            {t.send.tryAgain}
          </Button>
        </ButtonPair>
      </ShellPinnedActions>
    </div>
  );
}
