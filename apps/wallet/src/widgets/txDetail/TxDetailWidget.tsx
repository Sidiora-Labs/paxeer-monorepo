'use client';

/**
 * Transaction detail (page sheet on the phone, 420 dialog on the desktop): status and amount, then titled inset
 * groups of 44 rows (details; transaction with the hash 6…4 in mono with copy and gas) and the wallet's token
 * transfers of one transaction. The widget holds no shell: the route passes the band (`header`) and the pinned actions (`pinned`).
 * Pending records and transfers refresh together; confirmed records call `onConfirmed`.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';
import { ethers } from 'ethers';
import { useWalletState } from '@/providers/WalletProvider';
import { formatUsd, shortenAddress } from '@/lib/format';
import { PAX_ICON_URL } from '@/lib/constants';
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { cn } from '@/lib/cn';
import { usePaxPriceQuery } from '@/lib/queries';
import { useTxDetailQuery } from '@/lib/queries/txDetail';
import { useScopedQuery } from '@/lib/queries/scope';
import { fetchTokenInfo } from '@/lib/api';
import type { Transaction } from '@/lib/data/types/transaction';
import { txDetailWording } from './wording';
import { TX_NOT_FOUND_MESSAGES } from '@/lib/locale/tx-not-found-messages';
import {
  ActivityRow,
  Button,
  CopyButton,
  FitText,
  IconButton,
  IconDisc,
  ListGroup,
  Notice,
  Skeleton,
  Spinner,
  TokenLogo,
} from '@/components/ui';
import { signed, TYPE } from '@/components/ui/kit-styles';
import { formatRawTokenAmount } from '@/lib/locale/formatters';
import type { Locale } from '@/lib/locale';
import type { Network } from '@/lib/networks';
import { explorerUrl, openExplorerPath } from '@/lib/security/navigation';
import { useLocale } from '@/providers/LocaleProvider';
import { FactsGroup, shortHash, type Fact } from '@/widgets/swap/FactsGroup';
import { StatusBadge } from '@/widgets/transactions/TransactionRow';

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
  network: Network;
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

function exactTransferAmount(
  raw: string | null | undefined,
  precision: number | null,
  locale: Locale
): string {
  if (precision === null || raw == null || !/^\d+$/.test(raw))
    return transferAmount(raw, precision, locale);
  const [whole, fraction] = ethers.formatUnits(raw, precision).split('.');
  const trimmed = fraction?.replace(/0+$/, '');
  const formatter = new Intl.NumberFormat(locale);
  const separator = new Intl.NumberFormat(locale, { minimumFractionDigits: 1 })
    .formatToParts(1)
    .find((part) => part.type === 'decimal')!.value;
  const digits = new Intl.NumberFormat(locale, { useGrouping: false });
  const localizedFraction = trimmed?.replace(/\d/g, (digit) => digits.format(Number(digit)));
  return `${formatter.format(BigInt(whole))}${trimmed ? `${separator}${localizedFraction}` : ''}`;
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

function transferAmount(
  raw: string | null | undefined,
  precision: number | null,
  locale: Locale
): string {
  if (precision === null || raw == null || !/^\d+$/.test(raw)) return '—';
  const amount = formatRawTokenAmount(raw, precision, locale);
  if (BigInt(raw) > 0n && /^0(?:[.,]0+)?$/.test(formatRawTokenAmount(raw, precision, 'en'))) {
    return `< ${formatRawTokenAmount('1', Math.min(precision, 6), locale)}`;
  }
  return amount;
}

function signedAmount(
  amount: string,
  raw: string | null | undefined,
  direction: ReturnType<typeof transferDirection>
): string {
  if (amount === '—' || !raw || !/^\d+$/.test(raw) || BigInt(raw) === 0n) return amount;
  return signed(amount, direction === 'self' ? 'zero' : direction === 'sent' ? 'down' : 'up');
}

function fmtDate(ts: string, locale: Locale) {
  const date = new Date(ts);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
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
  const { t: catalog, locale, formatNumber } = useLocale();
  const words = txDetailWording[locale];
  const t = catalog.activity;
  const { activeAccount } = useWalletState();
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
        `${exactTransferAmount(tt.total?.value, tokenPrecision(tt.token?.decimals), locale)} ${tt.token?.symbol || '???'}`
    );
  const incoming = relevantTransfers
    .filter((tt) => transferDirection(tt.from?.hash, tt.to?.hash, addr) === 'received')
    .map(
      (tt) =>
        `${exactTransferAmount(tt.total?.value, tokenPrecision(tt.token?.decimals), locale)} ${tt.token?.symbol || '???'}`
    );
  if (nativeMovement && nativeDirection === 'sent')
    outgoing.unshift(`${exactTransferAmount(tx.value, 18, locale)} PAX`);
  if (nativeMovement && nativeDirection === 'received')
    incoming.unshift(`${exactTransferAmount(tx.value, 18, locale)} PAX`);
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
        ? `${outgoing.map((leg) => (leg.startsWith('—') ? leg : signed(leg, 'down'))).join(' + ')} → ${incoming.map((leg) => (leg.startsWith('—') ? leg : signed(leg, 'up'))).join(' + ')}`
        : multipleTransfers
          ? words.transferCount.replace('{count}', formatNumber(relevantTransfers.length))
          : direction === 'unrelated'
            ? words.noWalletTransfer
            : `${signedAmount(transferAmount(rawAmount, decimals, locale), rawAmount, direction)} ${symbol}`;

  const paxValue =
    !primaryTransfer &&
    !multipleTransfers &&
    direction !== 'unrelated' &&
    /^\d+$/.test(String(tx?.value ?? ''))
      ? Number(ethers.formatUnits(String(tx.value), 18))
      : 0;
  const fiat = paxPrice?.latest && paxValue > 0 ? formatUsd(paxValue * paxPrice.latest) : null;

  const fee = `${transferAmount(tx?.fee?.value, 18, locale)} PAX`;

  const isPending = query.isPendingTransaction;
  const isFailed = tx?.status === 'error';
  const statusLabel = tx?.status === 'ok' ? t.confirmed : isFailed ? t.failed : t.pending;
  const statusTone = tx?.status === 'ok' ? 'success' : isFailed ? 'danger' : undefined;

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
                ? words.sentToSelf
                : t.contractCall;

  const counterpartyAddress = primaryTransfer
    ? isSent
      ? primaryTransfer.to?.hash || ''
      : primaryTransfer.from?.hash || ''
    : isSent
      ? tx?.to?.hash || ''
      : tx?.from?.hash || '';
  const counterpartyLabel = isSent ? t.to : t.from;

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
      used: formatNumber(used),
      limit: limit > 0 ? formatNumber(limit) : null,
      utilPct: limit > 0 ? Math.round((used / limit) * 100) : null,
    };
  })();
  const gasPriceLabel = (() => {
    if (!tx?.gas_price) return null;
    try {
      return `${transferAmount(tx.gas_price, 9, locale)} ${words.gasUnit}`;
    } catch {
      return null;
    }
  })();

  const chain = String(query.network.chainId);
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
        { label: t.date, value: tx.timestamp ? fmtDate(tx.timestamp, locale) : '—' },
        ...(approval
          ? ([
              {
                label: words.spender,
                value: shortenAddress(approval.spender),
                mono: true,
                trailing: (
                  <CopyButton
                    copiedLabel={catalog.common.copied}
                    value={approval.spender}
                    label={words.spender}
                    glyph={16}
                  />
                ),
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
                        tokenPrecision(approvalToken.data?.decimals),
                        locale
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
                    copiedLabel={catalog.common.copied}
                    value={counterpartyAddress}
                    label={isSent ? t.copyRecipient : t.copySender}
                    glyph={16}
                    onCopied={onCopied}
                  />
                ),
              } satisfies Fact,
            ]
          : []),
        { label: t.network, value: query.network.name },
        {
          label:
            tx.from?.hash?.toLowerCase() !== addr
              ? `${t.networkFee} · ${words.paidBySender}`
              : t.networkFee,
          value: fee,
        },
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
              <CopyButton
                copiedLabel={catalog.common.copied}
                value={fullHash}
                label={t.copyHash}
                glyph={16}
                onCopied={onCopied}
              />
              {onPaxscan && !explorerAction && explorerUrl(`/tx/${fullHash}`, query.network) && (
                <IconButton
                  label={t.viewInExplorer}
                  glyph={16}
                  onClick={() => openExplorerPath(`/tx/${fullHash}`, query.network)}
                  className="text-pax-tertiary"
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
                value: `${gasInfo.used}${gasInfo.limit ? ` / ${gasInfo.limit}` : ''}${gasInfo.utilPct !== null ? ` (${formatNumber(gasInfo.utilPct)}%)` : ''}`,
              } satisfies Fact,
            ]
          : []),
        ...(gasPriceLabel ? [{ label: t.gasPrice, value: gasPriceLabel } satisfies Fact] : []),
      ]
    : [];

  return (
    <div className="flex flex-col" data-ui="tx-detail">
      {header?.(title)}
      <div className="flex-1 px-4 pb-6 pt-6 desktop:px-0 desktop:pb-0 desktop:pt-0">
        {isLoading ? (
          <div
            className="flex flex-col items-center pt-4"
            role="status"
            aria-label={t.loadingTransaction}
          >
            <Skeleton className="size-12 rounded-full" />
            <Skeleton className="mt-4 h-6 w-32" />
            <Skeleton className="mt-2 h-3 w-20" />
            <FactsGroup
              className="mt-6"
              facts={Array.from({ length: 5 }, (_, i) => ({
                label: [t.status, t.date, t.from, t.network, t.networkFee][i],
                value: <Skeleton className="h-4 w-20" />,
              }))}
            />
          </div>
        ) : query.isIndexing ? (
          <div className="flex flex-col items-center pt-8 text-center" role="status">
            <IconDisc role="info" size={56}>
              <Spinner size={20} />
            </IconDisc>
            <h2 className={cn('mt-4 text-pax-primary', TYPE.title)}>{t.pending}</h2>
            <FactsGroup
              className="mt-6"
              facts={[
                {
                  label: t.hash,
                  value: shortHash(txHash),
                  mono: true,
                  trailing: (
                    <CopyButton
                      copiedLabel={catalog.common.copied}
                      value={txHash}
                      label={t.copyHash}
                      glyph={16}
                    />
                  ),
                },
              ]}
            />
          </div>
        ) : !tx ? (
          <div className="flex flex-col items-center pt-8 text-center" aria-live="polite">
            <IconDisc role="danger" size={56}>
              <AlertTriangle aria-hidden="true" />
            </IconDisc>
            <h2 className={cn('mt-4 text-pax-primary', TYPE.title)}>{words.loadFailed}</h2>
            <p className={cn('mt-2 text-pax-secondary', TYPE.callout)}>
              {query.isNotFound ? TX_NOT_FOUND_MESSAGES[locale].notFoundBody : t.checkConnection}
            </p>
            {query.isNotFound && !pinned && (
              <div className="mt-6 flex w-full flex-col gap-2">
                <Button size="block" loading={isRefetching} onClick={() => void refetch()}>
                  {t.tryAgain}
                </Button>
                {explorerUrl(`/tx/${fullHash}`, query.network) && (
                  <Button
                    size="block"
                    variant="secondary"
                    onClick={() => openExplorerPath(`/tx/${fullHash}`, query.network)}
                  >
                    {t.viewInExplorer}
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center">
              {isPending ? (
                <IconDisc role="info" size={56}>
                  <Spinner size={20} />
                </IconDisc>
              ) : isFailed ? (
                <IconDisc role="danger" size={56}>
                  <X aria-hidden="true" />
                </IconDisc>
              ) : (
                <span className="relative inline-flex size-12">
                  <TokenLogo symbol={symbol} src={iconUrl} size={48} />
                  {direction !== 'unrelated' && !multipleTransfers && (
                    <StatusBadge
                      kind={
                        swapLike ? 'swap' : isSent || direction === 'self' ? 'sent' : 'received'
                      }
                    />
                  )}
                </span>
              )}
              {amountLabel && (
                <p data-ui="tx-amount" className="mt-4 w-full min-w-0 text-pax-primary">
                  <FitText>{amountLabel}</FitText>
                </p>
              )}
              {fiat && (
                <p className={cn('mt-1 tabular-nums text-pax-secondary', TYPE.rowSub)}>{fiat}</p>
              )}
            </div>

            {isFailed && (
              <Notice tone="error" title={t.failedTitle} className="mt-6">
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
              <p className={cn('mt-2 px-4 text-pax-tertiary', TYPE.footnote)}>
                {words.updated.replace(
                  '{time}',
                  fmtDate(new Date(dataUpdatedAt).toISOString(), locale)
                )}
              </p>
            )}
            <FactsGroup className="mt-6" title={t.transactionGroup} facts={technical} />

            {relevantTransfers.length > 0 && (
              <ListGroup
                eyebrow={t.tokenTransfers}
                label={t.tokenTransfers}
                surface="raised"
                className="mt-6"
              >
                {relevantTransfers.map((tt, i) => {
                  const ttDirection = transferDirection(tt.from?.hash, tt.to?.hash, addr);
                  const ttSent = ttDirection === 'sent';
                  const ttSelf = ttDirection === 'self';
                  const ttSym = tt.token?.symbol || '???';
                  const ttAmt = transferAmount(
                    tt.total?.value,
                    tokenPrecision(tt.token?.decimals),
                    locale
                  );
                  const token = tokenAddressOf(tt);
                  return (
                    <ActivityRow
                      key={i}
                      className="rounded-none"
                      icon={
                        <span className="relative inline-flex size-10 shrink-0">
                          <TokenLogo
                            symbol={ttSym}
                            src={rewriteLogoUrl(tt.token?.icon_url)}
                            size={40}
                          />
                          <StatusBadge kind={ttSent || ttSelf ? 'sent' : 'received'} />
                        </span>
                      }
                      title={`${ttSelf ? t.selfTransfer : ttSent ? t.sent : t.received} ${ttSym}`}
                      sub={
                        ttSent
                          ? `${t.to} ${shortenAddress(tt.to?.hash || '')}`
                          : `${t.from} ${shortenAddress(tt.from?.hash || '')}`
                      }
                      amount={`${signedAmount(ttAmt, tt.total?.value, ttDirection)} ${ttSym}`}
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
        <p className={cn('px-4 pb-2 text-pax-secondary', TYPE.footnote)} role="status">
          {words.stillPending}
        </p>
      )}
      {pinned?.({
        state,
        hash: fullHash,
        network: query.network,
        retry,
        refetch: () => void refetch(),
        refetching: isRefetching,
      })}
    </div>
  );
}
