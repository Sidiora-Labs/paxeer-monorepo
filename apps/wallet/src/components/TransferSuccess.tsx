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
} from '@sidioralabs/paxeer-wallet';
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
import {
  explorerUrl as networkExplorerUrl,
  openExplorerPath,
  openExternalUrl,
} from '@/lib/security/navigation';
import { getMessages } from '@/lib/locale/messages';
import type { Locale } from '@/lib/locale';
import { rootNetwork, type Network } from '@/lib/networks';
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
  networkFee?: string;
  locale?: Locale;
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

function AnimatedCheckmark({ label }: { label: string }) {
  return (
    <motion.svg animate="visible" className="size-6" initial="hidden" viewBox="0 0 100 100">
      <title>{label}</title>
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

type ResultWords = Readonly<{
  transferStatus: string;
  replacedBy: string;
  retainedEvidence: string;
  storageWarning: string;
  submitted: string;
  receipted: string;
  committed: string;
}>;

const RESULT_WORDS: Readonly<Record<Locale, ResultWords>> = {
  en: {
    transferStatus: 'Transfer status',
    replacedBy: 'Replaced by {hash}',
    retainedEvidence: 'Saved evidence for block {block}; current status requires revalidation.',
    storageWarning:
      'The transfer status is available, but this browser could not save its network for reload.',
    submitted: 'Submitted',
    receipted: 'Receipted',
    committed: 'Committed',
  },
  es: {
    transferStatus: 'Estado de la transferencia',
    replacedBy: 'Reemplazada por {hash}',
    retainedEvidence: 'Datos guardados del bloque {block}; el estado actual requiere validación.',
    storageWarning:
      'El estado de la transferencia está disponible, pero este navegador no pudo guardar su red para recargar.',
    submitted: 'Enviada',
    receipted: 'Recibida',
    committed: 'Confirmada',
  },
  fr: {
    transferStatus: 'État du transfert',
    replacedBy: 'Remplacé par {hash}',
    retainedEvidence: 'Preuve enregistrée pour le bloc {block} ; l’état actuel doit être revalidé.',
    storageWarning:
      'L’état du transfert est disponible, mais ce navigateur n’a pas pu enregistrer son réseau pour le rechargement.',
    submitted: 'Soumis',
    receipted: 'Reçu',
    committed: 'Confirmé',
  },
  de: {
    transferStatus: 'Überweisungsstatus',
    replacedBy: 'Ersetzt durch {hash}',
    retainedEvidence:
      'Gespeicherter Nachweis für Block {block}; der aktuelle Status muss erneut geprüft werden.',
    storageWarning:
      'Der Überweisungsstatus ist verfügbar, aber der Browser konnte das Netzwerk nicht für ein Neuladen speichern.',
    submitted: 'Übermittelt',
    receipted: 'Empfangen',
    committed: 'Bestätigt',
  },
  pt: {
    transferStatus: 'Estado da transferência',
    replacedBy: 'Substituída por {hash}',
    retainedEvidence:
      'Evidência salva para o bloco {block}; o estado atual precisa ser revalidado.',
    storageWarning:
      'O estado da transferência está disponível, mas este navegador não conseguiu salvar sua rede para recarregar.',
    submitted: 'Enviada',
    receipted: 'Recebida',
    committed: 'Confirmada',
  },
  ar: {
    transferStatus: 'حالة التحويل',
    replacedBy: 'تم الاستبدال بواسطة {hash}',
    retainedEvidence: 'دليل محفوظ للكتلة {block}؛ تتطلب الحالة الحالية إعادة التحقق.',
    storageWarning: 'حالة التحويل متاحة، لكن تعذر على هذا المتصفح حفظ شبكتها لإعادة التحميل.',
    submitted: 'تم الإرسال',
    receipted: 'تم الاستلام',
    committed: 'تم التأكيد',
  },
  it: {
    transferStatus: 'Stato del trasferimento',
    replacedBy: 'Sostituito da {hash}',
    retainedEvidence:
      'Prova salvata per il blocco {block}; lo stato attuale richiede una nuova verifica.',
    storageWarning:
      'Lo stato del trasferimento è disponibile, ma questo browser non ha potuto salvarne la rete per il ricaricamento.',
    submitted: 'Inviato',
    receipted: 'Ricevuto',
    committed: 'Confermato',
  },
  hi: {
    transferStatus: 'ट्रांसफ़र की स्थिति',
    replacedBy: '{hash} द्वारा बदला गया',
    retainedEvidence: 'ब्लॉक {block} का प्रमाण सहेजा गया; वर्तमान स्थिति का फिर सत्यापन आवश्यक है।',
    storageWarning:
      'ट्रांसफ़र की स्थिति उपलब्ध है, लेकिन यह ब्राउज़र दोबारा लोड करने के लिए इसका नेटवर्क नहीं सहेज सका।',
    submitted: 'भेजा गया',
    receipted: 'प्राप्त',
    committed: 'पुष्टि हुई',
  },
  ja: {
    transferStatus: '送金状況',
    replacedBy: '{hash}に置き換えられました',
    retainedEvidence: 'ブロック{block}の証拠を保存済みです。現在の状態は再検証が必要です。',
    storageWarning:
      '送金状況は取得できましたが、このブラウザーでは再読み込み用にネットワークを保存できませんでした。',
    submitted: '送信済み',
    receipted: '受領済み',
    committed: '確定済み',
  },
  ko: {
    transferStatus: '송금 상태',
    replacedBy: '{hash}(으)로 대체됨',
    retainedEvidence: '블록 {block}의 증거를 저장했습니다. 현재 상태는 재검증이 필요합니다.',
    storageWarning:
      '송금 상태는 확인되지만 이 브라우저에서 새로고침을 위한 네트워크를 저장하지 못했습니다.',
    submitted: '제출됨',
    receipted: '접수됨',
    committed: '확정됨',
  },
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

export function transferExplorerNetwork(origin: TransferOrigin | null): Network | null {
  if (!origin?.explorerUrl) return null;
  return {
    chainId: origin.chainId,
    name: '',
    rpcUrl: origin.rpcUrl,
    explorerUrl: origin.explorerUrl,
    kind: origin.chainId === rootNetwork().chainId ? 'root' : 'virtual',
  };
}

export function TransferSuccess(props: TransferSuccessProps) {
  const { observation, error, origin, waitingForConnection } = useTransferObservation(
    props.transfer
  );
  const network = transferExplorerNetwork(origin);
  const path = `/tx/${props.transfer.hash}`;
  const url = network ? networkExplorerUrl(path, network) : null;
  return (
    <TransferSuccessResult
      {...props}
      explorerUrl={url ?? undefined}
      onExplorerView={
        network && url
          ? () => {
              openExplorerPath(path, network);
            }
          : undefined
      }
      observation={observation}
      error={error ? RESULT_WORDS[props.locale ?? 'en'].storageWarning : ''}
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
  networkFee,
  locale = 'en',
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
  const t = getMessages(locale);
  const words = RESULT_WORDS[locale];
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
  const shortHash = txHash.length > 18 ? `${txHash.slice(0, 10)}…${txHash.slice(-8)}` : txHash;
  const key: TransferTitleKey = completed
    ? 'completed'
    : receipted
      ? 'receipted'
      : observation.truth;
  const titles: Record<TransferTitleKey, string> = {
    submitted: t.send.resultSubmitted,
    pending: t.send.resultPending,
    unknown: t.send.resultUnknown,
    replaced: t.send.resultReplaced,
    reverted: t.send.resultReverted,
    included: t.send.resultIncluded,
    receipted: t.send.resultIncluded,
    completed: t.send.sendCompleted,
  };
  const title = labels.titles?.[key] ?? titles[key];
  const amountText = `${toAmount || fromAmount} ${toSymbol || fromSymbol}`;
  const funds = labels.funds?.[key]?.replace('{amount}', amountText).replace('{to}', toLabel);

  return (
    <div
      aria-label={words.transferStatus}
      data-transfer-hash={transfer.hash}
      data-transfer-chain={transfer.chainId}
      className="flex w-full flex-col items-center gap-4 px-4 pb-6 pt-6"
    >
      <div className="order-last w-full">
        <ActionsHost>
          {failed && onRetry ? (
            <ButtonPair>
              <Button variant="secondary" size="block" onClick={() => onDone(terminal)}>
                {labels.close ?? t.common.close}
              </Button>
              <Button variant="primary" size="block" onClick={onRetry}>
                {labels.retry ?? t.send.tryAgain}
              </Button>
            </ButtonPair>
          ) : !terminal && (onExplorerView || explorerUrl) ? (
            <ButtonPair>
              <Button
                variant="secondary"
                size="block"
                onClick={() => {
                  if (onExplorerView) onExplorerView();
                  else if (explorerUrl) openExternalUrl(explorerUrl);
                }}
              >
                {labels.explorerLink ?? t.send.viewInExplorer}
              </Button>
              <Button variant="primary" size="block" onClick={() => onDone(terminal)}>
                {labels.close ?? t.common.close}
              </Button>
            </ButtonPair>
          ) : (
            <Button variant="primary" size="block" onClick={() => onDone(terminal)}>
              {completed ? (labels.done ?? t.common.done) : (labels.close ?? t.common.close)}
            </Button>
          )}
        </ActionsHost>
      </div>

      <IconDisc role={completed ? 'success' : failed ? 'danger' : 'info'} size={iconSize}>
        {completed ? (
          <AnimatedCheckmark label={t.send.sendCompleted} />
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
          { label: labels.from ?? t.send.from, value: fromLabel || '—' },
          { label: labels.to ?? t.send.to, value: toLabel || '—' },
          {
            label: labels.amount ?? t.send.amountLabel,
            value: `${fromAmount} ${fromSymbol}`,
            emphasis: true,
          },
          { label: t.send.networkFee, value: networkFee ? `≈ ${networkFee} PAX` : '—' },
          { label: t.activity.status, value: title },
        ]}
      />

      <div
        data-testid="transaction-hash"
        className="flex min-h-row-compact w-full flex-wrap items-center gap-2 rounded-16 bg-pax-raised-card p-1"
      >
        <span className={cn('w-full px-3 text-pax-secondary', TYPE.rowSub)}>{t.activity.hash}</span>
        <span
          title={txHash}
          className={cn(
            'min-w-0 flex-1 whitespace-nowrap pl-3 font-mono text-pax-primary',
            TYPE.rowSub
          )}
        >
          {shortHash}
        </span>
        <CopyButton
          value={txHash}
          label={labels.copy ?? t.send.copyHash}
          copiedLabel={t.common.copied}
          glyph={16}
        />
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
            aria-label={labels.explorer ?? t.send.viewInExplorer}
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
            {labels.explorerLink ?? t.send.viewInExplorer}
            <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        )}
      </div>
      {observation.replacementHash && (
        <p className={cn('w-full break-all text-pax-secondary', TYPE.footnote)}>
          {words.replacedBy.replace('{hash}', observation.replacementHash)}
        </p>
      )}

      <div className="w-full rounded-16 bg-pax-raised-card p-4">
        <ol aria-label={t.activity.status} className="flex flex-wrap gap-2">
          {LADDER_RUNGS.map((rung) => {
            const reached = observation.steps.filter(
              (step) =>
                step.rung !== null && LADDER_RUNGS.indexOf(step.rung) >= LADDER_RUNGS.indexOf(rung)
            );
            const evidence =
              (rung === 'committed'
                ? reached.find((step) => step.rung === 'committed' && step.source === 'explorer')
                : undefined) ??
              reached.find((step) => step.rung === rung) ??
              statusLadder.highest(reached);
            return (
              <li
                key={rung}
                data-rung={rung}
                data-reached={Boolean(evidence)}
                data-source={evidence?.source}
                data-evidence={evidence?.state}
                className={cn(
                  'min-w-0 flex-1 rounded-control px-3 py-2 text-center',
                  TYPE.footnote,
                  evidence
                    ? 'bg-pax-info-container text-pax-info'
                    : 'bg-pax-raised-control text-pax-secondary'
                )}
              >
                {words[rung]}
              </li>
            );
          })}
        </ol>
        {waitingForConnection && (
          <p
            data-transfer-connection
            role="status"
            className={cn('mt-2 text-pax-secondary', TYPE.footnote)}
          >
            {labels.waitingConnection ?? t.send.waitingConnection}
          </p>
        )}
        {observation.lastVerified && observation.steps.length === 0 && (
          <p data-retained-evidence className={cn('mt-2 text-pax-secondary', TYPE.footnote)}>
            {words.retainedEvidence.replace(
              '{block}',
              String(observation.lastVerified.blockNumber)
            )}
          </p>
        )}
      </div>
    </div>
  );
}

function InlineActions({ children }: { children: ReactNode }) {
  return <PinnedActions variant="inline">{children}</PinnedActions>;
}
