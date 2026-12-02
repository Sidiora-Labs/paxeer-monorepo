'use client';

import { useState, useEffect } from 'react';
import {
  JsonRpcClient,
  LADDER_RUNGS,
  observeTransfer,
  recoverTransferObservation,
  statusLadder,
  submittedTransfer,
  type TransferIdentity,
  type TransferObservation,
  type TransferTruth,
} from '@paxeer/wallet';
import { StatusLadder } from '@/account/StatusLadder';
import { motion } from 'framer-motion';
import type { ComponentType, ReactNode } from 'react';
import { ExternalLink, X } from 'lucide-react';
import {
  Button,
  ButtonPair,
  CopyButton,
  FactsCard,
  IconDisc,
  Notice,
  PinnedActions,
  Spinner,
} from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { openExplorerPath } from '@/lib/security/navigation';
import { transferObservationsRepository } from '@/platform/storage/repositories';
import { motionDurations, motionEase } from '@/theme/motion';
import {
  resolveTransferOrigin,
  saveTransferObservation,
  transferStorageKey,
  type TransferOrigin,
} from './transferOrigin';

interface TransferSuccessProps {
  fromLabel: string;
  fromAmount: string;
  fromSymbol: string;
  toLabel: string;
  toAmount?: string;
  toSymbol?: string;
  transfer: TransferIdentity;
  explorerUrl?: string;
  submissionWarning?: string;
  onExplorerView?: () => void;
  onDone: (terminal: boolean) => void;
  onTerminalChange?: (terminal: boolean) => void;
  /** Offered on a reverted or replaced transfer: sends the same transfer again. */
  onRetry?: () => void;
  /** Places the actions; the kit's inline pinned area by default, the shell's pinned area in a sheet. */
  actionsHost?: ComponentType<{ children: ReactNode }>;
  /** Wording of the result, defaulting to English. */
  labels?: TransferSuccessLabels;
  /** Status icon size: 40 in a phone sheet, 56 in the desktop card. */
  iconSize?: 40 | 56;
}

/** Title keys of the result: each observed truth, plus completed and receipted. */
export type TransferTitleKey = TransferTruth | 'completed' | 'receipted';

export interface TransferSuccessLabels {
  done?: string;
  close?: string;
  retry?: string;
  /** Accessible name of the explorer link. */
  explorer?: string;
  /** Visible text of the explorer link. */
  explorerLink?: string;
  copy?: string;
  from?: string;
  to?: string;
  amount?: string;
  waitingConnection?: string;
  /** Titles by state (sentence case in the wording catalogue). */
  titles?: Partial<Record<TransferTitleKey, string>>;
  /** What happened to the funds, by state (W-8); `{amount}` and `{to}` are filled in. */
  funds?: Partial<Record<TransferTitleKey, string>>;
}

const draw = {
  hidden: { pathLength: 0, opacity: 0 },
  visible: (i: number) => ({
    pathLength: 1,
    opacity: 1,
    transition: {
      pathLength: {
        delay: i * motionDurations.normal,
        type: 'spring',
        duration: motionDurations.shimmer,
        bounce: 0.2,
        ease: motionEase,
      },
      opacity: { delay: i * motionDurations.normal, duration: motionDurations.quick },
    },
  }),
};

function AnimatedCheckmark() {
  return (
    <motion.svg animate="visible" className="size-6" initial="hidden" viewBox="0 0 100 100">
      <title>Success</title>
      <motion.circle
        custom={0}
        cx="50"
        cy="50"
        r="42"
        stroke="var(--color-status-success)"
        style={{
          strokeWidth: 2,
          strokeLinecap: 'round',
          fill: 'transparent',
        }}
        variants={draw as any}
      />
      <motion.path
        custom={1}
        d="M32 50L45 63L68 35"
        stroke="var(--color-status-success)"
        style={{
          strokeWidth: 2.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          fill: 'transparent',
        }}
        variants={draw as any}
      />
    </motion.svg>
  );
}

const OBSERVATION_INTERVAL_MS = 2000;

const TRUTH_TITLES: Readonly<Record<TransferTruth, string>> = {
  submitted: 'Transfer Submitted',
  pending: 'Transfer Pending',
  unknown: 'Transfer Status Unknown',
  replaced: 'Transfer Replaced',
  reverted: 'Transfer Reverted',
  included: 'Transfer Included',
};

function recoverObservation(identity: TransferIdentity): TransferObservation {
  try {
    const raw = transferObservationsRepository.read()[transferStorageKey(identity)];
    return raw ? recoverTransferObservation(identity, raw) : submittedTransfer(identity);
  } catch {
    return submittedTransfer(identity);
  }
}

export function createTransferObservationClient(url: string): JsonRpcClient {
  return new JsonRpcClient({
    url,
    timeoutMs: 10_000,
    fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
  });
}

export interface TransferReadState {
  observation: TransferObservation;
  failedReads: number;
}

export function transferReadFailed(state: TransferReadState): TransferReadState {
  return { observation: state.observation, failedReads: state.failedReads + 1 };
}

export function transferReadSucceeded(
  state: TransferReadState,
  next: TransferObservation
): TransferReadState {
  const sameBlock =
    next.blockHash &&
    next.blockHash === state.observation.blockHash &&
    next.truth === state.observation.truth;
  const observation =
    next.warning &&
    sameBlock &&
    LADDER_RUNGS.indexOf(statusLadder.highest(state.observation.steps)?.rung ?? 'submitted') >
      LADDER_RUNGS.indexOf(statusLadder.highest(next.steps)?.rung ?? 'submitted')
      ? { ...next, steps: state.observation.steps }
      : next;
  return { observation, failedReads: next.warning ? state.failedReads + 1 : 0 };
}

export function useTransferObservation(identity: TransferIdentity): {
  observation: TransferObservation;
  error: string;
  origin: TransferOrigin | null;
  waitingForConnection: boolean;
} {
  const [observation, setObservation] = useState<TransferObservation>(() =>
    submittedTransfer(identity)
  );
  const [error, setError] = useState('');
  const [waitingForConnection, setWaitingForConnection] = useState(false);
  const [origin, setOrigin] = useState<TransferOrigin | null>(null);

  useEffect(() => {
    let cancelled = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = recoverObservation(identity);
    setObservation(current);
    setError('');
    setWaitingForConnection(false);
    let reads: TransferReadState = { observation: current, failedReads: 0 };
    let retainedOrigin: TransferOrigin;
    let persistenceError = '';
    setOrigin(null);
    try {
      retainedOrigin = resolveTransferOrigin(identity);
      setOrigin(retainedOrigin);
    } catch {
      setWaitingForConnection(true);
      return;
    }
    const persist = (next: TransferObservation) => {
      try {
        saveTransferObservation(next, retainedOrigin);
        persistenceError = '';
      } catch {
        persistenceError =
          'Observation is available, but this browser could not save its original network for reload.';
      }
    };
    // Retain the origin before the first request, including offline/pending submissions.
    persist(current);
    setError(persistenceError);
    const rpc = createTransferObservationClient(retainedOrigin.rpcUrl);
    const tick = async () => {
      if (cancelled || running) return;
      if (timer) clearTimeout(timer);
      running = true;
      try {
        const next = await observeTransfer((method, params) => rpc.call(method, params), current, {
          url: retainedOrigin.statusUrl,
        });
        if (cancelled) return;
        reads = transferReadSucceeded(reads, next);
        current = reads.observation;
        setObservation(current);
        persist(current);
        setError(persistenceError);
        setWaitingForConnection(reads.failedReads >= 3);
      } catch {
        if (!cancelled) {
          reads = transferReadFailed(reads);
          setWaitingForConnection(reads.failedReads >= 3);
        }
      } finally {
        running = false;
        if (!cancelled) timer = setTimeout(tick, OBSERVATION_INTERVAL_MS);
      }
    };
    void tick();
    window.addEventListener('online', tick);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', tick);
    };
  }, [identity.hash, identity.chainId]);

  const matches =
    observation.identity.hash.toLowerCase() === identity.hash.toLowerCase() &&
    observation.identity.chainId === identity.chainId;
  return {
    observation: matches ? observation : submittedTransfer(identity),
    error: matches ? error : '',
    origin: matches && origin?.chainId === identity.chainId ? origin : null,
    waitingForConnection: matches && waitingForConnection,
  };
}

export function TransferSuccess(props: TransferSuccessProps) {
  const { observation, error, origin, waitingForConnection } = useTransferObservation(
    props.transfer
  );
  return (
    <TransferSuccessResult
      {...props}
      explorerUrl={undefined}
      onExplorerView={
        origin?.explorerUrl
          ? () => {
              openExplorerPath(`/tx/${props.transfer.hash}`);
            }
          : undefined
      }
      observation={observation}
      error={error}
      waitingForConnection={waitingForConnection}
    />
  );
}

export function TransferSuccessResult({
  fromLabel,
  fromAmount,
  fromSymbol,
  toLabel,
  toAmount,
  toSymbol,
  transfer,
  explorerUrl,
  submissionWarning,
  onExplorerView,
  onDone,
  onTerminalChange,
  onRetry,
  actionsHost: ActionsHost = InlineActions,
  labels = {},
  iconSize = 40,
  observation,
  error,
  waitingForConnection = false,
}: TransferSuccessProps & {
  observation: TransferObservation;
  error: string;
  waitingForConnection?: boolean;
}) {
  const txHash = transfer.hash;
  const completed =
    observation.truth === 'included' && observation.steps.some((step) => step.rung === 'committed');
  const receipted =
    observation.truth === 'included' &&
    statusLadder.highest(observation.steps)?.rung === 'receipted';
  const failed = observation.truth === 'reverted' || observation.truth === 'replaced';
  const terminal = completed || failed;
  useEffect(() => {
    onTerminalChange?.(terminal);
  }, [onTerminalChange, terminal]);
  const shortHash = txHash.length > 12 ? `${txHash.slice(0, 6)}…${txHash.slice(-4)}` : txHash;
  const key: TransferTitleKey = completed
    ? 'completed'
    : receipted
      ? 'receipted'
      : observation.truth;
  const title =
    labels.titles?.[key] ??
    (completed ? 'Transfer Completed' : receipted ? 'Receipted' : TRUTH_TITLES[observation.truth]);
  const amountText = `${toAmount || fromAmount} ${toSymbol || fromSymbol}`;
  const funds = labels.funds?.[key]?.replace('{amount}', amountText).replace('{to}', toLabel);

  return (
    <div
      aria-label="Transfer status"
      data-transfer-hash={transfer.hash}
      data-transfer-chain={transfer.chainId}
      className="flex w-full flex-col items-center gap-4 px-4 pb-6 pt-6"
    >
      <div className="order-last w-full">
        <ActionsHost>
          {failed && onRetry ? (
            <ButtonPair>
              <Button variant="secondary" size="block" onClick={() => onDone(terminal)}>
                {labels.close ?? 'Close'}
              </Button>
              <Button variant="primary" size="block" onClick={onRetry}>
                {labels.retry ?? 'Try again'}
              </Button>
            </ButtonPair>
          ) : (
            <Button variant="primary" size="block" onClick={() => onDone(terminal)}>
              {completed ? (labels.done ?? 'Done') : (labels.close ?? 'Close')}
            </Button>
          )}
        </ActionsHost>
      </div>

      <IconDisc role={completed ? 'success' : failed ? 'danger' : 'warning'} size={iconSize}>
        {completed ? (
          <AnimatedCheckmark />
        ) : failed ? (
          <X aria-hidden="true" />
        ) : (
          <Spinner size={20} />
        )}
      </IconDisc>
      <motion.h2
        key={transfer.hash}
        data-truth={observation.truth}
        aria-live="polite"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: motionDurations.fade, ease: motionEase }}
        className={cn('text-center text-pax-strong', TYPE.headline)}
      >
        {title}
      </motion.h2>
      <p data-transfer-summary className={cn('-mt-2 text-center text-pax-secondary', TYPE.rowSub)}>
        {funds ?? amountText}
      </p>

      {(error || submissionWarning) && (
        <Notice tone="warning" className="w-full">
          {error && <span role="alert">{error}</span>}
          {submissionWarning && <span className="block">{submissionWarning}</span>}
        </Notice>
      )}

      <FactsCard
        className="w-full"
        rows={[
          { label: labels.from ?? 'From', value: fromLabel || '—' },
          { label: labels.to ?? 'To', value: toLabel || '—' },
          {
            label: labels.amount ?? 'Amount',
            value: `${fromAmount} ${fromSymbol}`,
            emphasis: true,
          },
        ]}
      />

      <div
        data-testid="transaction-hash"
        className="flex min-h-row-compact w-full items-center gap-2 rounded-16 bg-pax-raised-card py-1 pl-4 pr-1"
      >
        <span className={cn('min-w-0 flex-1 truncate font-mono text-pax-primary', TYPE.rowSub)}>
          {shortHash}
        </span>
        <CopyButton value={txHash} label={labels.copy ?? 'Copy transaction hash'} glyph={16} />
      </div>
      {(onExplorerView || explorerUrl) && (
        <a
          href={explorerUrl}
          role={onExplorerView ? 'link' : undefined}
          tabIndex={onExplorerView ? 0 : undefined}
          onKeyDown={
            onExplorerView
              ? (event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    onExplorerView();
                  }
                }
              : undefined
          }
          target="_blank"
          rel="noopener noreferrer"
          aria-label={labels.explorer ?? 'Explorer'}
          onClick={
            onExplorerView
              ? (event) => {
                  event.preventDefault();
                  onExplorerView();
                }
              : undefined
          }
          className={cn(
            'inline-flex min-h-row-compact items-center gap-1 rounded-6 px-2 text-pax-action-text active:opacity-60',
            TYPE.bodyStrong
          )}
        >
          {labels.explorerLink ?? 'View in explorer'}
          <ExternalLink aria-hidden="true" className="size-4" />
        </a>
      )}
      {observation.replacementHash && (
        <p className={cn('w-full break-all text-pax-secondary', TYPE.footnote)}>
          Replaced by {observation.replacementHash}
        </p>
      )}

      <div className="w-full rounded-16 bg-pax-raised-card p-4">
        <StatusLadder steps={observation.steps} />
        {waitingForConnection && (
          <p
            data-transfer-connection
            role="status"
            className={cn('mt-2 text-pax-secondary', TYPE.footnote)}
          >
            {labels.waitingConnection ?? 'Waiting for connection'}
          </p>
        )}
        {observation.lastVerified && observation.steps.length === 0 && (
          <p data-retained-evidence className={cn('mt-2 text-pax-secondary', TYPE.footnote)}>
            Saved evidence for block {observation.lastVerified.blockNumber}; current status requires
            revalidation.
          </p>
        )}
      </div>
    </div>
  );
}

function InlineActions({ children }: { children: ReactNode }) {
  return <PinnedActions variant="inline">{children}</PinnedActions>;
}
