'use client';

/** Page `to/amount`: the recipient row, the amount, the balance portions and the fee line. */
import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { AmountEntry, Button, Chip, IconButton, ListGroup, ListRow, Notice, Spinner } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { CHAIN_MISMATCH, useSendFlow } from '../SendFlowProvider';
import { amountProblem, fiatValue, fill, recipientDisplay, selectedPortion } from '../sendEntry';
import { FeeInfoSheet, useFeeInfo } from './FeeInfoSheet';

const LIVE = /Insufficient balance|decimals/;
const PORTIONS = [25, 50, 75, 100] as const;

export function AmountStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const { t, formatCurrency } = useLocale();
  const feeInfo = useFeeInfo();
  const box = useRef<HTMLDivElement>(null);
  const feeLine = useRef<HTMLSpanElement>(null);
  const [touched, setTouched] = useState(false);
  useShellHeader({ variant: 'sheet-pushed', title: t.send.amountTitle }, [t.send.amountTitle]);
  useEffect(() => {
    const input = box.current?.querySelector('input');
    if (!input) return;
    input.id = 'send-amount';
    input.setAttribute('enterkeyhint', 'done');
    input.focus({ preventScroll: true });
  }, [flow === null]);
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { form, selectedToken: token } = flow.state;
  const amount = form.amount;
  const problem = amount ? amountProblem(amount, token) : null;
  const live = problem && LIVE.test(problem) ? problem : '';
  const error = live || (touched ? form.error : '');
  const value = fiatValue(amount, token?.priceUsd);
  const converted = !token?.priceUsd ? '—' : !amount ? formatCurrency(0) : value === null ? '—' : `~${formatCurrency(value)}`;
  const portion = selectedPortion(amount, token);
  /* The main button says what is missing (K-2): no amount or more than the balance. */
  const insufficient = Boolean(live && /Insufficient balance/.test(live));
  const missing = !amount
    ? t.send.enterAmount
    : insufficient
      ? fill(t.send.insufficient, { symbol: token?.symbol ?? 'PAX' })
      : '';
  const blocked = Boolean(missing);
  const review = () => {
    setTouched(true);
    if (blocked) return;
    flow.openReview();
  };

  const fee = flow.feePreview;
  const footnote = !amount ? (
    t.send.feeWaiting
  ) : fee === null ? (
    t.send.feeEstimating
  ) : fee === 'unavailable' ? (
    <span data-role="fee-unavailable">{`${t.send.networkFee}: ${t.send.unavailable}`}</span>
  ) : (
    <span ref={feeLine} className="inline-flex items-center gap-1">
      {fill(t.send.feeUpTo, { amount: fee.amountPax })}
      <IconButton label={t.send.feeInfo} glyph={16} className="-my-3" onClick={feeInfo.open}>
        <Info aria-hidden="true" />
      </IconButton>
    </span>
  );

  return (
    <div data-send-step="amount" className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0">
      {flow.notice && (
        <Notice tone={flow.notice === CHAIN_MISMATCH ? 'warning' : 'error'}>{flow.notice}</Notice>
      )}
      <ListGroup>
        <ListRow
          className="bg-pax-raised-card"
          kind="edit"
          title={t.send.to}
          value={recipientDisplay(form.to, flow.recipientLabel)}
          onClick={() => shell.pop()}
        />
      </ListGroup>
      <div
        ref={box}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            review();
          }
        }}
      >
        <AmountEntry
          value={amount}
          onValueChange={(next) => {
            form.setAmount(next);
            flow.setNotice('');
          }}
          label={t.send.amountLabel}
          unit={token?.symbol}
          converted={converted}
          error={error || undefined}
        />
      </div>
      <ShellPinnedActions
        footnote={footnote}
        accessory={
          token ? (
            <div className="flex flex-col items-center gap-2">
              <span className="text-pax-secondary">{fill(t.send.balance, { amount: `${token.balance} ${token.symbol}` })}</span>
              <div className="flex gap-2">
                {PORTIONS.map((pct) => (
                  <Chip
                    key={pct}
                    selected={portion === pct}
                    onClick={() => {
                      form.applyPercentage(pct, token);
                      flow.setNotice('');
                    }}
                  >
                    {pct === 100 ? t.send.max : `${pct}%`}
                  </Chip>
                ))}
              </div>
            </div>
          ) : undefined
        }
      >
        <Button variant="primary" size="block" disabled={blocked} onClick={review}>
          {missing || t.send.review}
        </Button>
      </ShellPinnedActions>
      <FeeInfoSheet fee={fee} onClose={feeInfo.close} anchor={feeLine} />
    </div>
  );
}
