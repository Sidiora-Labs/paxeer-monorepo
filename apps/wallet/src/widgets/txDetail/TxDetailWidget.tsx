'use client';

/**
 * Transaction detail (page sheet on the phone, 420 dialog on the desktop): status and amount, then titled inset
 * groups of 44 rows (details; transaction with the hash 6…4 in mono with copy and gas) and the wallet's token
 * transfers of one transaction. The widget holds no shell: the route passes the band (`header`) and the pinned actions (`pinned`).
 * Pending records and transfers refresh together; confirmed records call `onConfirmed`.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ExternalLink, X } from 'lucide-react';
import { ethers } from 'ethers';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import { formatUsd, shortenAddress } from '@/lib/format';
import { PAX_ICON_URL } from '@/lib/constants';
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { cn } from '@/lib/cn';
import { usePaxPriceQuery } from '@/lib/queries';
import { useTxDetailQuery } from '@/lib/queries/txDetail';
import { useScopedQuery } from '@/lib/queries/scope';
import { fetchTokenInfo } from '@/lib/api';
import type { Transaction } from '@/lib/data/types/transaction';
import { txDetailWording as words } from './wording';
import {
  ActivityRow,
  Button,
  CopyButton,
  IconButton,
  IconDisc,
  ListGroup,
  Notice,
  Skeleton,
  Spinner,
  TokenLogo,
} from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { useLocale } from '@/providers/LocaleProvider';
import { FactsGroup, shortHash, type Fact } from '@/widgets/swap/FactsGroup';
import { updatedLabel } from '@/widgets/transactions/groupByDay';
import { RowIcon, StatusBadge } from '@/widgets/transactions/TransactionRow';

/** Prefilled send entry of a failed native or token send (rule 5). */
export interface TxDetailRetry {
  token: string;
  to: string;
  amount?: string;
  chain?: string;
}

export interface TxDetailPinnedContext {
  state: 'loading' | 'error' | 'pending' | 'confirmed' | 'failed';
  hash: string;
  retry: TxDetailRetry | null;
  refetch: () => void;
  refetching: boolean;
}

export interface TxDetailWidgetProps {
  txHash: string;
  onBack?: () => void;
  onPaxscan?: (path?: string) => void;
  /** Band of the sheet, given the title ("Sent", "Received", "Swap", "Contract call", "Transaction"). */
  header?: (title: string) => ReactNode;
  /** Pinned actions of the sheet. */
  pinned?: (context: TxDetailPinnedContext) => ReactNode;
  /** A pending transaction was read as settled. */
  onConfirmed?: () => void;
  /** Transfer row tap: the token contract and its symbol. */
  onTransferToken?: (token: string, symbol: string) => void;
  onCopied?: () => void;
  /** The explorer is the pinned (or footer) action; when false the hash row carries the explorer link. */
  explorerAction?: boolean;
}

interface DetailTransfer {
  from?: { hash?: string } | null;
  to?: { hash?: string } | null;
  token?: {
    symbol?: string;
    decimals?: unknown;
    icon_url?: string | null;
    address?: string | null;
    address_hash?: string | null;
  } | null;
  total?: { value?: string | null } | null;
}

const APPROVAL = new ethers.Interface(['function approve(address spender, uint256 amount)']);

function approvalOf(tx: Transaction | undefined): { spender: string; amount: string } | null {
  if (!tx) return null;
  try {
    const decoded = APPROVAL.parseTransaction({ data: tx.raw_input });
    if (decoded?.name === 'approve')
      return { spender: String(decoded.args[0]), amount: String(decoded.args[1]) };
  } catch {
    // The indexer may expose decoded input before raw input.
  }
  if (!tx.decoded_input?.method_call?.startsWith('approve(')) return null;
  const spender = tx.decoded_input.parameters[0]?.value;
  const amount = tx.decoded_input.parameters[1]?.value;
  return typeof spender === 'string' &&
    ethers.isAddress(spender) &&
    typeof amount === 'string' &&
    /^\d+$/.test(amount) &&
    BigInt(amount) <= ethers.MaxUint256
    ? { spender, amount }
    : null;
}

function exactTransferAmount(raw: string | null | undefined, precision: number | null): string {
  if (precision === null || raw == null || !/^\d+$/.test(raw))
    return transferAmount(raw, precision);
  const [whole, fraction] = ethers.formatUnits(raw, precision).split('.');
  const trimmed = fraction?.replace(/0+$/, '');
  return `${BigInt(whole).toLocaleString('en-US')}${trimmed ? `.${trimmed}` : ''}`;
}

function tokenPrecision(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) {
    return null;
  }
  const precision = Number(value);
  // ethers.formatUnits supports integer precisions up to 80.
  return Number.isInteger(precision) && precision >= 0 && precision <= 80 ? precision : null;
}

function transferDirection(from: string | undefined, to: string | undefined, address: string) {
  if (!address) return 'unrelated';
  const sent = from?.toLowerCase() === address;
  const received = to?.toLowerCase() === address;
  return sent && received ? 'self' : sent ? 'sent' : received ? 'received' : 'unrelated';
}

function transferAmount(raw: string | null | undefined, precision: number | null): string {
  if (precision === null) return `Amount unavailable (precision unknown; raw: ${raw ?? 'unknown'})`;
  if (raw == null || !/^\d+$/.test(raw)) return 'Amount unavailable (invalid raw amount)';
  try {
    const value = ethers.formatUnits(raw, precision);
    const n = Number(value);
    if (n === 0) return '0';
    if (n < 0.0001) return '< 0.0001';
    if (n >= 1000000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
    return n.toFixed(5);
  } catch {
    return 'Amount unavailable (invalid raw amount)';
  }
}

function fmtUnits(value: string, decimals = 18) {
  try {
    return ethers.formatUnits(value || '0', decimals);
  } catch {
    return value;
  }
}

function fmtDate(ts: string) {
  try {
    const d = new Date(ts);
    return (
      d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
      ' at ' +
      d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
    );
  } catch {
    return ts;
  }
}

function tokenAddressOf(transfer: DetailTransfer): string {
  return transfer.token?.address_hash || transfer.token?.address || '';
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The prefilled send entry of a failed send of this wallet, or null for any other failed kind. */
export function failedSendRetry(
  tx: any,
  address: string,
  chain: string | undefined
): TxDetailRetry | null {
  if (!tx || tx.status !== 'error' || tx.from?.hash?.toLowerCase() !== address) return null;
  const target: string = tx.to?.hash ?? '';
  const input: string = tx.raw_input ?? tx.input ?? '0x';
  if (
    ADDRESS.test(target) &&
    (input === '0x' || input === '') &&
    /^\d+$/.test(String(tx.value ?? ''))
  ) {
    const value = BigInt(String(tx.value));
    if (value > 0n)
      return { token: 'pax', to: target, amount: ethers.formatUnits(value, 18), chain };
  }
  const decoded = tx.decoded_input;
  if (
    ADDRESS.test(target) &&
    typeof decoded?.method_call === 'string' &&
    decoded.method_call.startsWith('transfer(')
  ) {
    const to = decoded.parameters?.[0]?.value;
    // The token's precision is not on a failed record: the send entry gets token and recipient only.
    if (typeof to === 'string' && ADDRESS.test(to)) return { token: target, to, chain };
  }
  return null;
}

export function TxDetailWidget({
  txHash,
  onBack: _onBack,
  onPaxscan,
  header,
  pinned,
  onConfirmed,
  onTransferToken,
  onCopied,
  explorerAction = true,
}: TxDetailWidgetProps) {
  const { t: catalog } = useLocale();
  const t = catalog.activity;
  const { activeAccount } = useWalletState();
  const wallet = useWallet();
  const query = useTxDetailQuery(txHash);
  const { data, isLoading, error, refetch, isRefetching, dataUpdatedAt } = query;
  const { data: paxPrice } = usePaxPriceQuery();

  const tx = data?.tx as any;
  const approval = approvalOf(data?.tx);
  const approvalToken = useScopedQuery({
    queryKey: ['txApprovalToken', tx?.to?.hash ?? ''],
    queryFn: () => fetchTokenInfo(tx.to.hash),
    enabled: Boolean(approval && tx?.to?.hash),
    staleTime: 30_000,
    retry: 1,
  });
  const tokenTransfers = (data?.tokenTransfers ?? []) as DetailTransfer[];

  const addr = activeAccount?.address?.toLowerCase() || '';
  const relevantTransfers = tokenTransfers.filter(
    (transfer) => transferDirection(transfer.from?.hash, transfer.to?.hash, addr) !== 'unrelated'
  );
  const primaryTransfer = relevantTransfers.length === 1 ? relevantTransfers[0] : undefined;
  const multipleTransfers = relevantTransfers.length > 1;
  const direction = primaryTransfer
    ? transferDirection(primaryTransfer.from?.hash, primaryTransfer.to?.hash, addr)
    : transferDirection(tx?.from?.hash, tx?.to?.hash, addr);
  const isSent = direction === 'sent';
  const symbol = primaryTransfer ? primaryTransfer.token?.symbol || '???' : 'PAX';
  const decimals = primaryTransfer ? tokenPrecision(primaryTransfer.token?.decimals) : 18;
  const rawAmount = primaryTransfer ? primaryTransfer.total?.value : tx?.value;
  const iconUrl = primaryTransfer ? rewriteLogoUrl(primaryTransfer.token?.icon_url) : PAX_ICON_URL;
  const nativeDirection = transferDirection(tx?.from?.hash, tx?.to?.hash, addr);
  const nativeMovement = /^\d+$/.test(String(tx?.value ?? '')) && BigInt(tx.value) > 0n;
  const outgoing = relevantTransfers
    .filter((tt) => transferDirection(tt.from?.hash, tt.to?.hash, addr) === 'sent')
    .map(
      (tt) =>
        `${exactTransferAmount(tt.total?.value, tokenPrecision(tt.token?.decimals))} ${tt.token?.symbol || '???'}`
    );
  const incoming = relevantTransfers
    .filter((tt) => transferDirection(tt.from?.hash, tt.to?.hash, addr) === 'received')
    .map(
      (tt) =>
        `${exactTransferAmount(tt.total?.value, tokenPrecision(tt.token?.decimals))} ${tt.token?.symbol || '???'}`
    );
  if (nativeMovement && nativeDirection === 'sent')
    outgoing.unshift(`${exactTransferAmount(tx.value, 18)} PAX`);
  if (nativeMovement && nativeDirection === 'received')
    incoming.unshift(`${exactTransferAmount(tx.value, 18)} PAX`);
  const swapLike = outgoing.length > 0 && incoming.length > 0;
  const contractCall =
    !approval &&
    !nativeMovement &&
    relevantTransfers.length === 0 &&
    Boolean(
      tx?.decoded_input?.method_call || tx?.method || (tx?.raw_input && tx.raw_input !== '0x')
    );
  const amountLabel =
    approval || contractCall
      ? null
      : swapLike
        ? `${outgoing.map((leg) => `−${leg}`).join(' + ')} → ${incoming.map((leg) => `+${leg}`).join(' + ')}`
        : multipleTransfers
          ? `${relevantTransfers.length} token transfers`
          : direction === 'unrelated'
            ? 'No wallet transfer'
            : `${direction === 'self' ? '' : isSent ? '-' : '+'}${transferAmount(rawAmount, decimals)} ${symbol}`;

  const paxValue =
    !primaryTransfer &&
    !multipleTransfers &&
    direction !== 'unrelated' &&
    /^\d+$/.test(String(tx?.value ?? ''))
      ? Number(fmtUnits(String(tx.value), 18))
      : 0;
  const fiat = paxPrice?.latest && paxValue > 0 ? formatUsd(paxValue * paxPrice.latest) : null;

  const fmtFee = () => {
    if (!tx?.fee?.value) return '0 PAX';
    const n = Number(fmtUnits(tx.fee.value, 18));
    if (n === 0) return '0 PAX';
    if (n < 0.00001) return '< 0.00001 PAX';
    return `-${n.toFixed(6)} PAX`;
  };

  const isPending = query.isPendingTransaction;
  const isFailed = tx?.status === 'error';
  const statusLabel = tx?.status === 'ok' ? t.confirmed : isFailed ? t.failed : t.pending;
  const statusTone = tx?.status === 'ok' ? 'success' : isFailed ? 'danger' : 'warning';

  const title = !tx
    ? t.transaction
    : approval
      ? `${words.approve}${approvalToken.data?.symbol ? ` ${approvalToken.data.symbol}` : ''}`
      : contractCall
        ? t.contractCall
        : swapLike
          ? t.swap
          : direction === 'sent'
            ? t.sent
            : direction === 'received'
              ? t.received
              : direction === 'self'
                ? t.sent
                : t.contractCall;

  const counterpartyAddress = primaryTransfer
    ? isSent
      ? primaryTransfer.to?.hash || ''
      : primaryTransfer.from?.hash || ''
    : isSent
      ? tx?.to?.hash || ''
      : tx?.from?.hash || '';
  const counterpartyLabel = isSent ? t.to : t.from;

  const revertReason =
    tx?.revert_reason ??
    tx?.decode?.parameters?.find((p: any) => p.name === 'revert_reason')?.value;

  // Announce confirmation once when a pending record settles successfully.
  const wasPending = useRef(false);
  const confirmed = useRef(onConfirmed);
  confirmed.current = onConfirmed;
  useEffect(() => {
    if (!isPending) {
      if (wasPending.current && tx?.status === 'ok') confirmed.current?.();
      wasPending.current = false;
      return;
    }
    wasPending.current = true;
  }, [isPending, txHash, tx]);

  const gasInfo = (() => {
    if (!tx?.gas_used) return null;
    const used = Number(tx.gas_used);
    const limit = Number(tx.gas_limit || tx.gas || 0);
    return {
      used: used.toLocaleString(),
      limit: limit > 0 ? limit.toLocaleString() : null,
      utilPct: limit > 0 ? Math.round((used / limit) * 100) : null,
    };
  })();
  const gasPriceLabel = (() => {
    if (!tx?.gas_price) return null;
    try {
      const gwei = Number(ethers.formatUnits(tx.gas_price, 'gwei'));
      return gwei < 1 ? `${(gwei * 1000).toFixed(2)} mGwei` : `${gwei.toFixed(2)} Gwei`;
    } catch {
      return null;
    }
  })();

  const chain =
    tx?.chain_id != null
      ? String(tx.chain_id)
      : wallet.chainId != null
        ? String(wallet.chainId)
        : undefined;
  const retry = failedSendRetry(tx, addr, chain);
  const state: TxDetailPinnedContext['state'] = isLoading
    ? 'loading'
    : !tx
      ? query.isIndexing
        ? 'pending'
        : 'error'
      : isFailed
        ? 'failed'
        : isPending
          ? 'pending'
          : 'confirmed';
  const stale = !!tx && !!error;

  const fullHash: string = tx?.hash ?? txHash;
  const details: Fact[] = tx
    ? [
        { label: t.status, value: statusLabel, tone: statusTone },
        { label: t.date, value: tx.timestamp ? fmtDate(tx.timestamp) : '—' },
        ...(approval
          ? ([
              {
                label: words.spender,
                value: shortenAddress(approval.spender),
                mono: true,
                trailing: <CopyButton value={approval.spender} label={words.spender} glyph={16} />,
              },
              {
                label: words.token,
                value: approvalToken.data?.symbol || shortenAddress(tx.to.hash),
                mono: !approvalToken.data?.symbol,
              },
              {
                label: words.approvalAmount,
                value:
                  BigInt(approval.amount) === ethers.MaxUint256
                    ? words.unlimited
                    : exactTransferAmount(
                        approval.amount,
                        tokenPrecision(approvalToken.data?.decimals)
                      ),
              },
            ] satisfies Fact[])
          : []),
        ...(contractCall
          ? [
              {
                label: words.method,
                value: tx.decoded_input?.method_call || tx.method || words.unknownMethod,
              },
            ]
          : []),
        ...(!approval &&
        !contractCall &&
        !swapLike &&
        !multipleTransfers &&
        direction !== 'unrelated' &&
        counterpartyAddress
          ? [
              {
                label: counterpartyLabel,
                value: shortenAddress(counterpartyAddress),
                mono: true,
                trailing: (
                  <CopyButton
                    value={counterpartyAddress}
                    label={isSent ? t.copyRecipient : t.copySender}
                    glyph={16}
                    onCopied={onCopied}
                  />
                ),
              } satisfies Fact,
            ]
          : []),
        { label: t.network, value: 'Paxeer' },
        { label: t.networkFee, value: fmtFee() },
      ]
    : [];
  const technical: Fact[] = tx
    ? [
        {
          label: t.hash,
          value: shortHash(fullHash),
          mono: true,
          trailing: (
            <>
              <CopyButton value={fullHash} label={t.copyHash} glyph={16} onCopied={onCopied} />
              {onPaxscan && !explorerAction && (
                <IconButton
                  label={t.viewInExplorer}
                  glyph={16}
                  onClick={() => onPaxscan(`/tx/${fullHash}`)}
                  className="text-pax-mid"
                >
                  <ExternalLink aria-hidden="true" />
                </IconButton>
              )}
            </>
          ),
        },
        ...(tx.block_number != null || tx.block != null
          ? [{ label: t.block, value: String(tx.block_number ?? tx.block) } satisfies Fact]
          : []),
        ...(gasInfo
          ? [
              {
                label: t.gasUsed,
                value: `${gasInfo.used}${gasInfo.limit ? ` / ${gasInfo.limit}` : ''}${gasInfo.utilPct !== null ? ` (${gasInfo.utilPct}%)` : ''}`,
              } satisfies Fact,
            ]
          : []),
        ...(gasPriceLabel ? [{ label: t.gasPrice, value: gasPriceLabel } satisfies Fact] : []),
      ]
    : [];

  return (
    <div className="flex flex-col">
      {header?.(title)}
      <div className="flex-1 px-4 pb-6 pt-6">
        {isLoading ? (
          <div
            className="flex flex-col items-center pt-4"
            role="status"
            aria-label={t.loadingTransaction}
          >
            <Skeleton className="size-14 rounded-full" />
            <Skeleton className="mt-4 h-6 w-[120px]" />
            <Skeleton className="mt-2 h-3 w-20" />
            <div className="mt-6 flex w-full flex-col gap-px overflow-hidden rounded-16 bg-pax-surface">
              {Array.from({ length: 5 }, (_, i) => (
                <div
                  key={i}
                  className="flex min-h-11 items-center justify-between bg-pax-card px-4"
                >
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-3 w-[72px]" />
                </div>
              ))}
            </div>
          </div>
        ) : query.isIndexing ? (
          <div className="flex flex-col items-center pt-8 text-center" role="status">
            <IconDisc role="warning" size={56}>
              <Spinner size={20} />
            </IconDisc>
            <h2 className={cn('mt-4 text-pax-off-white', TYPE.title3)}>{t.pending}</h2>
            <FactsGroup
              className="mt-6"
              facts={[
                {
                  label: t.hash,
                  value: shortHash(txHash),
                  mono: true,
                  trailing: <CopyButton value={txHash} label={t.copyHash} glyph={16} />,
                },
              ]}
            />
          </div>
        ) : !tx ? (
          <div className="flex flex-col items-center pt-8 text-center" aria-live="polite">
            <IconDisc role="danger" size={56}>
              <AlertTriangle aria-hidden="true" />
            </IconDisc>
            <h2 className={cn('mt-4 text-pax-off-white', TYPE.title3)}>{t.loadFailed}</h2>
            <p className={cn('mt-2 text-pax-subtle', TYPE.callout)}>{t.checkConnection}</p>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center">
              {isPending ? (
                <IconDisc role="warning" size={56}>
                  <Spinner size={20} />
                </IconDisc>
              ) : isFailed ? (
                <IconDisc role="danger" size={56}>
                  <X aria-hidden="true" />
                </IconDisc>
              ) : (
                <span className="relative inline-flex size-14">
                  <TokenLogo symbol={symbol} src={iconUrl} size={64} className="size-14" />
                  {direction !== 'unrelated' && !multipleTransfers && (
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full bg-pax-control text-pax-light ring-2 ring-pax-bg [&_svg]:size-3"
                    >
                      {isSent ? <ArrowUpRight /> : <ArrowDownLeft />}
                    </span>
                  )}
                </span>
              )}
              {amountLabel && (
                <p
                  data-ui="tx-amount"
                  className="mt-4 max-w-full break-words text-size-30 font-bold tabular-nums text-pax-off-white"
                >
                  {amountLabel}
                </p>
              )}
              {fiat && (
                <p className={cn('mt-1 tabular-nums text-pax-subtle', TYPE.rowSub)}>{fiat}</p>
              )}
            </div>

            {isFailed && (
              <Notice
                tone="error"
                title={revertReason ? t.revertReason : t.failedTitle}
                className="mt-6"
              >
                {revertReason ? <span className="break-all font-mono">{revertReason}</span> : null}
                {revertReason ? ' ' : null}
                {t.failedFunds}
              </Notice>
            )}

            <FactsGroup className="mt-6" title={t.detailsGroup} facts={details} />
            {data?.transferStatus === 'unavailable' && (
              <Notice tone="error" title={words.transfersUnavailable} className="mt-6">
                <p>{words.transfersSource}</p>
                <Button
                  variant="text"
                  loading={isRefetching}
                  onClick={() => void query.refetchTransfers()}
                >
                  {words.retry}
                </Button>
              </Notice>
            )}
            {stale && dataUpdatedAt > 0 && (
              <p className={cn('mt-2 px-4 text-pax-mid', TYPE.footnote)}>
                {updatedLabel(dataUpdatedAt)}
              </p>
            )}
            <FactsGroup className="mt-6" title={t.transactionGroup} facts={technical} />

            {relevantTransfers.length > 0 && (
              <ListGroup eyebrow={t.tokenTransfers} label={t.tokenTransfers} className="mt-6">
                {relevantTransfers.map((tt, i) => {
                  const ttDirection = transferDirection(tt.from?.hash, tt.to?.hash, addr);
                  const ttSent = ttDirection === 'sent';
                  const ttSelf = ttDirection === 'self';
                  const ttSym = tt.token?.symbol || '???';
                  const ttAmt = transferAmount(tt.total?.value, tokenPrecision(tt.token?.decimals));
                  const token = tokenAddressOf(tt);
                  return (
                    <ActivityRow
                      key={i}
                      className="rounded-none"
                      icon={
                        <RowIcon
                          symbol={ttSym}
                          native={false}
                          glyph={null}
                          badge={<StatusBadge kind={ttSent || ttSelf ? 'sent' : 'received'} />}
                        />
                      }
                      title={`${ttSelf ? t.selfTransfer : ttSent ? t.sent : t.received} ${ttSym}`}
                      sub={
                        ttSent
                          ? `${t.to} ${shortenAddress(tt.to?.hash || '')}`
                          : `${t.from} ${shortenAddress(tt.from?.hash || '')}`
                      }
                      amount={`${ttSelf ? '' : ttSent ? '-' : '+'}${ttAmt} ${ttSym}`}
                      direction={ttSent || ttSelf ? 'out' : 'in'}
                      onClick={
                        token && onTransferToken ? () => onTransferToken(token, ttSym) : undefined
                      }
                    />
                  );
                })}
              </ListGroup>
            )}
          </>
        )}
      </div>
      {query.slowPending && (
        <p className={cn('px-4 pb-2 text-pax-subtle', TYPE.footnote)} role="status">
          {words.stillPending}
        </p>
      )}
      {pinned?.({
        state,
        hash: fullHash,
        retry,
        refetch: () => void refetch(),
        refetching: isRefetching,
      })}
    </div>
  );
}
