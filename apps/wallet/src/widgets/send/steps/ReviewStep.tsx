'use client';

/**
 * Page `to/amount/review`: what is sent, to whom, on which network, for what fee; Confirm sends it.
 *
 * Phase 1 of the send sheet (review, pending, result). On a phone it is titled groups of rows with one main
 * action (back in the header cancels); while the send is signed and submitted the page turns into the pending
 * phase in place. On the desktop the host presents this page as an alertdialog over the form, with Cancel and
 * Confirm side by side.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import {
  Button,
  ButtonPair,
  Dialog,
  IconButton,
  ListGroup,
  ListRow,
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
import { FeeInfoSheet, useFeeInfo } from './FeeInfoSheet';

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
function Pending({ label, message }: { label: string; message: string }) {
  return (
    <div
      data-send-phase="pending"
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center"
    >
      <Spinner size={32} className="text-pax-action-text" />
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
  const { t, p } = useLocale();
  return (
    <>
      {shortfall && (
        <Notice tone="error" title={t.send.feeShortfallTitle}>
          {fill(t.send.feeShortfallBody, {
            needed: shortfall.needed,
            available: shortfall.available,
          })}
        </Notice>
      )}
      {rejected && (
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
  desktop,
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
      {disabled && !submitting ? label : desktop ? t.common.confirm : t.send.confirmLabel}
    </Button>
  );
}

export function ReviewStep() {
  const flow = useSendFlow();
  const shell = useShell();
  const wallet = useWallet();
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const { t, p, formatCurrency } = useLocale();
  useEffect(() => {
    if (wallet.status === 'ready') setUnlockOpen(false);
  }, [wallet.status]);
  const feeInfo = useFeeInfo();
  const feeRow = useRef<HTMLSpanElement>(null);
  const submitting = flow?.submitting ?? false;
  const desktop = shell.interface === 'desktop';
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
  const symbol = token?.symbol ?? '';
  const amountText = `${form.amount} ${symbol}`.trim();
  const fee = flow.feePreview;
  const value = fiatValue(form.amount, token?.priceUsd);
  const feeValue =
    fee === null
      ? t.send.feeEstimating
      : fee === 'unavailable'
        ? t.send.unavailable
        : fill(t.send.upTo, { amount: fee.amountPax });

  /* Phase 2 on a phone: the page turns into the pending state while the send is signed and submitted. */
  if (submitting && !desktop) {
    return (
      <div data-send-step="review">
        <Pending
          label={fill(t.send.sendingAmount, { amount: amountText })}
          message={t.send.pendingMessage}
        />
      </div>
    );
  }

  const name = flow.recipientLabel ? recipientDisplay(form.to, flow.recipientLabel) : null;
  return (
    <div
      data-send-step="review"
      className="flex flex-col gap-6 px-4 pb-6 pt-2 desktop:px-0 desktop:pt-0"
    >
      <ListGroup eyebrow={t.send.groupSending}>
        <Fact term={t.send.amountLabel} strong>
          {amountText}
        </Fact>
        <Fact term={t.send.groupValue}>{value === null ? '—' : formatCurrency(value)}</Fact>
      </ListGroup>
      <ListGroup eyebrow={t.send.to}>
        {name && <Fact term={t.send.recipientName}>{name}</Fact>}
        <ListRow
          kind="stacked"
          title={t.send.fullAddress}
          value={
            <span className="font-mono" title={form.to}>
              <span className="block">{form.to.slice(0, 21)}</span>
              <span className="block">{form.to.slice(21)}</span>
            </span>
          }
          className="min-h-row-compact bg-pax-raised-card"
        />
      </ListGroup>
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
          <Notice tone="warning">{`${t.send.networkFee}: ${t.send.unavailable}`}</Notice>
        </div>
      )}
      <ReviewNotices
        shortfall={flow.shortfall}
        rejected={flow.rejected}
        status={wallet.status}
        onUnlock={() => setUnlockOpen(true)}
      />
      {submitting && desktop && (
        <p
          role="status"
          aria-live="polite"
          className={cn('text-center text-pax-secondary', TYPE.footnote)}
        >
          {fill(t.send.sendingAmount, { amount: amountText })}
        </p>
      )}
      <ShellPinnedActions>
        {desktop ? (
          <ButtonPair>
            <Button
              variant="secondary"
              size="block"
              disabled={submitting}
              onClick={() => shell.pop()}
            >
              {t.common.cancel}
            </Button>
            <ReviewConfirmButton
              submitting={submitting}
              shortfall={Boolean(flow.shortfall)}
              status={wallet.status}
              desktop
              onConfirm={() => void flow.confirm()}
            />
          </ButtonPair>
        ) : (
          <ReviewConfirmButton
            submitting={submitting}
            shortfall={Boolean(flow.shortfall)}
            status={wallet.status}
            desktop={false}
            onConfirm={() => void flow.confirm()}
          />
        )}
      </ShellPinnedActions>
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
