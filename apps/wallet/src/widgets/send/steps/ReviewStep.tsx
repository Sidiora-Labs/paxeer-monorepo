'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import {
  Button,
  CopyButton,
  FitText,
  TokenLogo,
  ButtonPair,
  Dialog,
  IconButton,
  ListGroup,
  Notice,
  Spinner,
} from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { useWallet, type WalletStatus } from '@/wallet/WalletProvider';
import { LockScreen } from '@/widgets/lock/LockScreen';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useSendFlow } from '../SendFlowProvider';
import { fiatValue, fill, recipientDisplay, type FeeShortfall } from '../sendEntry';
import { formatHumanTokenAmount } from '@/lib/locale/formatters';
import type { SendableToken } from '../useSendableTokens';
import { FeeInfoSheet, SEND_FINISH_WORDS, useFeeInfo } from './FeeInfoSheet';

/** One 44 row of a review group: term on the start, value on the end. */
function Fact({
  term,
  children,
  strong = false,
}: {
  term: string;
  children: ReactNode;
  strong?: boolean;
}) {
  return (
    <div
      data-review-row
      className="flex min-h-row-compact flex-wrap items-center justify-between gap-x-3 bg-pax-raised-card px-4 py-2"
    >
      <span className={cn('shrink-0 text-pax-secondary', TYPE.rowSub)}>{term}</span>
      <span
        className={cn(
          'ms-auto min-w-0 break-words text-right tabular-nums',
          strong
            ? cn('text-pax-strong', TYPE.bodyStrong)
            : cn('text-pax-primary', TYPE.rowSubStrong)
        )}
      >
        {children}
      </span>
    </div>
  );
}

/** Phase 2: the 40 spinner, the step label and what happens meanwhile. */
export function ReviewPending({ label, message }: { label: string; message: string }) {
  return (
    <div
      data-send-phase="pending"
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center"
    >
      <Spinner size={40} className="text-pax-action-text" />
      <p className={cn('text-pax-strong', TYPE.bodyStrong)}>{label}</p>
      <p className={cn('text-pax-secondary', TYPE.footnote)}>{message}</p>
    </div>
  );
}

export function shouldLeaveReview(
  resolved: boolean,
  reviewValid: boolean,
  submitting: boolean,
  status: WalletStatus
): boolean {
  return resolved && !reviewValid && !submitting && status === 'ready';
}

export function ReviewNotices({
  shortfall,
  rejected,
  status,
  onUnlock,
}: {
  shortfall: FeeShortfall | null;
  rejected: boolean;
  status: WalletStatus;
  onUnlock(): void;
}) {
  const { t, p, locale } = useLocale();
  return (
    <>
      {shortfall && (
        <Notice tone="error" title={SEND_FINISH_WORDS[locale].fundsTitle}>
          {fill(t.send.feeShortfallBody, {
            needed: shortfall.needed,
            available: shortfall.available,
          })}
        </Notice>
      )}
      {rejected && !shortfall && (
        <Notice tone="warning" title={t.send.rejectedTitle}>
          {t.send.rejectedFunds}
        </Notice>
      )}
      {status === 'locked' && (
        <Notice
          tone="warning"
          title={t.shell.unlockWallet}
          action={{ label: p.unlock, onClick: onUnlock }}
        />
      )}
      {status !== 'ready' && status !== 'locked' && (
        <Notice tone="warning">{t.common.loading}</Notice>
      )}
    </>
  );
}

export function ReviewConfirmButton({
  submitting,
  shortfall,
  status,
  onConfirm,
}: {
  submitting: boolean;
  shortfall: boolean;
  status: WalletStatus;
  desktop: boolean;
  onConfirm(): void;
}) {
  const { t } = useLocale();
  const disabled = submitting || shortfall || status !== 'ready';
  const label = shortfall
    ? t.send.feeShortfallTitle
    : status === 'locked'
      ? t.shell.unlockWallet
      : status !== 'ready'
        ? t.common.loading
        : t.send.confirmLabel;
  return (
    <Button
      variant="primary"
      size="block"
      aria-label={label}
      loading={submitting}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onConfirm();
      }}
    >
      {label}
    </Button>
  );
}

export function ReviewTransferDetails({
  amount,
  token,
  recipient,
  recipientLabel,
}: {
  amount: string;
  token: SendableToken | null;
  recipient: string;
  recipientLabel?: string | null;
}) {
  const { t, locale, formatCurrency } = useLocale();
  const symbol = token?.symbol ?? '';
  const amountText = amount
    ? formatHumanTokenAmount(amount, token?.decimals ?? 18, locale, symbol)
    : '—';
  const value = fiatValue(amount, token?.priceUsd);
  return (
    <>
      <div data-review-hero className="flex min-w-0 flex-col items-center gap-4 text-center">
        <TokenLogo size={64} symbol={symbol} src={token?.iconUrl} />
        <span className={cn('text-pax-secondary', TYPE.footnote)}>{t.send.groupSending}</span>
        <FitText label={amountText} className="text-pax-strong">
          {amountText}
        </FitText>
        <span className={cn('text-pax-secondary', TYPE.footnote)}>
          {value === null ? '—' : formatCurrency(value)}
        </span>
      </div>
      <ListGroup eyebrow={t.send.to}>
        {recipientLabel && (
          <Fact term={t.send.recipientName}>{recipientDisplay(recipient, recipientLabel)}</Fact>
        )}
        <div data-review-address className="flex items-center gap-2 bg-pax-raised-card p-4">
          <div className="min-w-0 flex-1">
            <p className={cn('text-pax-secondary', TYPE.rowSub)}>{t.send.fullAddress}</p>
            <p className={cn('break-all font-mono text-pax-primary', TYPE.body)}>{recipient}</p>
          </div>
          <CopyButton value={recipient} label={t.send.copyAddress} copiedLabel={t.common.copied} />
        </div>
      </ListGroup>
    </>
  );
}

export function ReviewFeeUnavailable() {
  const { locale } = useLocale();
  const words = SEND_FINISH_WORDS[locale];
  return (
    <Notice tone="warning" title={words.feeUnavailableTitle}>
      {words.feeUnavailableBody}
    </Notice>
  );
}

export function ReviewActions({
  submitting,
  shortfall,
  status,
  onCancel,
  onConfirm,
}: {
  submitting: boolean;
  shortfall: boolean;
  status: WalletStatus;
  onCancel(): void;
  onConfirm(): void;
}) {
  const { t } = useLocale();
  return (
    <ShellPinnedActions>
      <ButtonPair className="self-stretch">
        <Button variant="secondary" size="block" disabled={submitting} onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <ReviewConfirmButton
          submitting={submitting}
          shortfall={shortfall}
          status={status}
          desktop={false}
          onConfirm={onConfirm}
        />
      </ButtonPair>
    </ShellPinnedActions>
  );
}

export function ReviewStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const wallet = useWallet();
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const { t, p, locale } = useLocale();
  useEffect(() => {
    if (wallet.status === 'ready') setUnlockOpen(false);
  }, [wallet.status]);
  const feeInfo = useFeeInfo();
  const feeRow = useRef<HTMLSpanElement>(null);
  const submitting = flow?.submitting ?? false;
  useShellHeader(
    {
      variant: 'sheet-pushed',
      title: t.send.reviewTitle,
      onBack: () => submitting,
      backDisabled: submitting,
    },
    [t.send.reviewTitle, submitting]
  );
  /* A review whose wallet, network or values changed is left with a notice. */
  const outdated =
    flow !== null && shouldLeaveReview(flow.resolved, flow.reviewValid, submitting, wallet.status);
  useEffect(() => {
    if (outdated) flow?.leaveReview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outdated]);
  if (!flow) return <Spinner size={32} className="mx-auto mt-10" />;
  const { form, selectedToken: token, activeNetwork } = flow.state;
  const amountText = form.amount
    ? formatHumanTokenAmount(form.amount, token?.decimals ?? 18, locale, token?.symbol)
    : '—';
  const fee = flow.feePreview;
  const feeValue =
    fee === null
      ? t.send.feeEstimating
      : fee === 'unavailable'
        ? t.send.unavailable
        : fill(t.send.upTo, { amount: fee.amountPax });

  return (
    <div
      data-send-step="review"
      className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      <ReviewTransferDetails
        amount={form.amount}
        token={token}
        recipient={form.to}
        recipientLabel={flow.recipientLabel}
      />
      <ListGroup eyebrow={t.send.groupDetails}>
        <Fact term={t.send.network}>{`${activeNetwork.name} (${activeNetwork.chainId})`}</Fact>
        <Fact term={t.send.networkFee}>
          <span ref={feeRow} className="inline-flex items-center gap-1">
            {feeValue}
            <IconButton
              label={t.send.feeInfo}
              glyph={16}
              className="-my-3 -mr-3 text-pax-tertiary"
              onClick={feeInfo.open}
            >
              <Info aria-hidden="true" />
            </IconButton>
          </span>
        </Fact>
        <Fact term={p.nonce}>
          {fee && fee !== 'unavailable' && fee.nonce !== null ? fee.nonce : p.automatic}
        </Fact>
      </ListGroup>
      {fee === 'unavailable' && (
        <div data-role="fee-unavailable">
          <ReviewFeeUnavailable />
        </div>
      )}
      <ReviewNotices
        shortfall={flow.shortfall}
        rejected={flow.rejected}
        status={wallet.status}
        onUnlock={() => setUnlockOpen(true)}
      />
      {submitting && (
        <ReviewPending
          label={fill(t.send.sendingAmount, { amount: amountText })}
          message={t.send.pendingMessage}
        />
      )}
      <ReviewActions
        submitting={submitting}
        shortfall={Boolean(flow.shortfall)}
        status={wallet.status}
        onCancel={() => shell.pop()}
        onConfirm={() => void flow.confirm()}
      />
      <Dialog
        open={unlockOpen && wallet.status === 'locked'}
        onClose={() => {
          if (!unlocking) setUnlockOpen(false);
        }}
        title={t.shell.unlockWallet}
        closeDisabled={unlocking}
      >
        <LockScreen
          custody={wallet.mode === 'embedded' ? 'embedded' : 'local'}
          onAttempt={setUnlocking}
        />
      </Dialog>
      <FeeInfoSheet fee={fee} onClose={feeInfo.close} anchor={feeRow} />
    </div>
  );
}
