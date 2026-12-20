'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SIDIORA_FEE_DENOM,
  PAXEER_CHAIN_ID,
  gasStation,
  GasStationError,
  type GasStationModule,
  type SponsoredBatch,
  type SponsoredConsent,
  type SponsoredSubmissionEvidence,
  webData,
  ethCall,
  ethQuantity,
  LEDGER_PRECOMPILE,
  type WalletCapsState,
  type WalletCapsSnapshot,
  type WebPayerGrant,
  type WebDataPaymentAvailability,
  feeToken,
  type FeeChoiceId,
  type ModuleProvider,
  type ModuleTransaction,
  sendModuleTransactionReceipted,
  requireAuthenticatedReceipt,
  matchReceiptTransaction,
  waitForSequencerReceipt,
  type SequencerReceiptAnswer,
  type SequencerRung,
} from '@sidioralabs/paxeer-wallet';
import { ADDR_PRECOMPILE_ADDRESS } from '@sidioralabs/layerx-sdk/browser';
import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  parseAbi,
  toEventSelector,
  type Hex,
  parseUnits,
} from 'viem';
import { useWallet } from '@/wallet/WalletProvider';
import {
  decodeInferenceRooms,
  decodeInferencePeer,
  inferenceId,
  type InferenceRoom,
  type InferencePeer,
} from '../../../../services/agent/sdk/typescript/src/inference_market';

export interface SurfaceLog {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export interface SurfaceEvent {
  readonly event: string;
  readonly fields: Readonly<Record<string, bigint | boolean | string>>;
}

export interface SurfaceModule {
  readonly address: string;
  send(from: string, tx: ModuleTransaction): Promise<string>;
  decodeEvent(log: SurfaceLog): SurfaceEvent;
}

export type ReceiptStatus = 'pending' | 'confirmed' | 'reverted';

export interface SentTransaction {
  readonly hash: string;
  readonly rung: SequencerRung;
  readonly status: ReceiptStatus;
  readonly events: readonly SurfaceEvent[];
}

export interface SurfaceWallet {
  readonly provider: ModuleProvider | null;
  readonly address: string | null;
}

export function useSurfaceWallet(): SurfaceWallet {
  const { status, wallet, address } = useWallet();
  return useMemo(
    () =>
      status === 'ready' && wallet && address
        ? { provider: wallet.provider, address }
        : { provider: null, address: null },
    [status, wallet, address]
  );
}

export interface InferenceRewardSource {
  readonly endpoint: string;
  readonly market: string;
}

export interface InferenceCredit {
  readonly asset: string;
  readonly earned: bigint;
  readonly claimed: bigint;
}

export type InferenceRead<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: T }
  | { readonly state: 'unavailable'; readonly reason: string };

export function useInferenceAsks(provider: ModuleProvider | null, address: string | null) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const key = useMemo(() => ({}), [provider, address, revision]);
  const [retained, setRetained] = useState<{
    key: object;
    result: InferenceRead<readonly InferenceRoom[]>;
  } | null>(null);
  useEffect(() => {
    if (!provider || !address) return;
    let alive = true;
    let inFlight = false;
    const read = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const rooms = decodeInferenceRooms(
          await provider.request({ method: 'px_getInferenceRooms', params: [] })
        );
        if (alive) setRetained({ key, result: { state: 'ready', value: rooms } });
      } catch (cause) {
        if (alive)
          setRetained({ key, result: { state: 'unavailable', reason: errorMessage(cause) } });
      } finally {
        inFlight = false;
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 5_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [provider, address, key]);
  const asks: InferenceRead<readonly InferenceRoom[]> =
    !provider || !address
      ? { state: 'unavailable', reason: 'Connect a wallet to read asks.' }
      : retained?.key === key
        ? retained.result
        : { state: 'loading' };
  return { asks, refresh };
}

export function inferenceRewardSource(): InferenceRewardSource | null {
  const endpoint = process.env.NEXT_PUBLIC_PAXAI_VIEWS_URL;
  const market = process.env.NEXT_PUBLIC_PAXAI_MARKET_ID;
  return endpoint && market ? { endpoint, market } : null;
}

function rewardQuantity(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,38})$/u.test(value))
    throw new TypeError('Invalid reward quantity');
  const amount = BigInt(value);
  if (amount >= 1n << 128n) throw new RangeError('Reward quantity exceeds 128 bits');
  return amount;
}

export function decodeInferenceCredit(value: unknown): InferenceCredit {
  if (!isRecord(value) || value.status !== 'available')
    throw new Error('Reward ledger credits are unavailable.');
  if (typeof value.asset !== 'string' || !/^0x[0-9a-f]{64}$/u.test(value.asset))
    throw new TypeError('Invalid reward asset');
  const asset = inferenceId(value.asset.slice(2));
  const earned = rewardQuantity(value.earned);
  const claimed = rewardQuantity(value.claimed);
  if (claimed > earned) throw new RangeError('Claimed rewards exceed earned rewards');
  return { asset, earned, claimed };
}

export async function readInferenceCredit(
  source: InferenceRewardSource,
  worker: string,
  signal: AbortSignal
): Promise<InferenceCredit> {
  inferenceId(source.market);
  inferenceId(worker);
  const endpoint = new URL(source.endpoint);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password)
    throw new TypeError('Invalid reward views endpoint');
  let cursor: string | null = null;
  let snapshot: string | null = null;
  let previous = '';
  const seen = new Set<string>();
  do {
    const url = new URL(
      `v1/ai/markets/${source.market}/participants`,
      `${endpoint.href.replace(/\/$/u, '')}/`
    );
    url.searchParams.set('kind', 'worker');
    url.searchParams.set('active_only', 'false');
    url.searchParams.set('limit', '32');
    if (snapshot) url.searchParams.set('snapshot', snapshot.slice(2));
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Reward ledger request failed (${response.status}).`);
    const page: unknown = await response.json();
    if (
      !isRecord(page) ||
      typeof page.snapshot_id !== 'string' ||
      !/^0x[0-9a-f]{64}$/u.test(page.snapshot_id) ||
      !isRecord(page.binding) ||
      page.binding.market !== `0x${source.market}` ||
      page.binding.rank !== 4 ||
      !isRecord(page.components) ||
      page.components.F06 !== 'available' ||
      !Array.isArray(page.rows) ||
      page.rows.length > 32 ||
      (snapshot !== null && snapshot !== page.snapshot_id)
    )
      throw new TypeError('Invalid or unavailable reward ledger page');
    snapshot = page.snapshot_id;
    for (const row of page.rows) {
      if (
        !isRecord(row) ||
        row.kind !== 'worker' ||
        typeof row.id !== 'string' ||
        !/^0x[0-9a-f]{64}$/u.test(row.id) ||
        row.id <= previous
      )
        throw new TypeError('Invalid reward participant');
      previous = row.id;
      if (row.id === `0x${worker}`) return decodeInferenceCredit(row.reward);
    }
    if (page.cursor !== null) {
      if (
        typeof page.cursor !== 'string' ||
        !/^(?:[0-9a-f]{2})+$/u.test(page.cursor) ||
        page.cursor.length > 2048 ||
        page.rows.length === 0 ||
        seen.has(page.cursor)
      )
        throw new TypeError('Invalid reward ledger cursor');
      seen.add(page.cursor);
    }
    cursor = page.cursor;
  } while (cursor !== null);
  throw new Error('No reward ledger entry for this peer.');
}

export function useInferenceEarnings(
  provider: ModuleProvider | null,
  address: string | null,
  source: InferenceRewardSource | null
): InferenceRead<{
  readonly peer: InferencePeer;
  readonly credit: InferenceRead<InferenceCredit>;
}> {
  const key = useMemo(() => ({}), [provider, address, source?.endpoint, source?.market]);
  const [retained, setRetained] = useState<{
    key: object;
    result: InferenceRead<{
      readonly peer: InferencePeer;
      readonly credit: InferenceRead<InferenceCredit>;
    }>;
  } | null>(null);
  useEffect(() => {
    if (!provider || !address) return;
    let alive = true;
    let inFlight = false;
    const abort = new AbortController();
    const read = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [publicKey] = await layerXDid(provider, address);
        const peerKey = inferenceId(publicKey.slice(2));
        const peer = decodeInferencePeer(
          await provider.request({ method: 'px_getInferencePeer', params: [peerKey] })
        );
        if (peer.peerKey !== peerKey) throw new TypeError('Inference peer key does not match');
        let credit: InferenceRead<InferenceCredit>;
        if (source) {
          try {
            credit = {
              state: 'ready',
              value: await readInferenceCredit(source, peer.worker, abort.signal),
            };
          } catch (cause) {
            credit = { state: 'unavailable', reason: errorMessage(cause) };
          }
        } else {
          credit = {
            state: 'unavailable',
            reason: 'Reward views endpoint and market are not configured.',
          };
        }
        if (alive) setRetained({ key, result: { state: 'ready', value: { peer, credit } } });
      } catch (cause) {
        if (alive)
          setRetained({ key, result: { state: 'unavailable', reason: errorMessage(cause) } });
      } finally {
        inFlight = false;
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 5_000);
    return () => {
      alive = false;
      abort.abort();
      window.clearInterval(timer);
    };
  }, [provider, address, key, source?.endpoint, source?.market]);
  if (!provider || !address)
    return { state: 'unavailable', reason: 'Connect a wallet to read earnings.' };
  return retained?.key === key ? retained.result : { state: 'loading' };
}

export async function verifyInferenceSettlement(
  provider: ModuleProvider,
  address: string,
  settlementAccount: string
): Promise<void> {
  const result = await provider.request({ method: 'px_resolveAccount', params: [address] });
  if (
    !isRecord(result) ||
    result.evm_address !== address.toLowerCase() ||
    result.layerx_account !== settlementAccount ||
    result.bound !== true
  )
    throw new Error('Settlement address does not match the room settlement account.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLog(value: unknown): value is SurfaceLog {
  return (
    isRecord(value) &&
    typeof value.address === 'string' &&
    typeof value.data === 'string' &&
    Array.isArray(value.topics) &&
    value.topics.every((topic) => typeof topic === 'string')
  );
}

export function receiptEvents(
  receipt: SequencerReceiptAnswer,
  surfaceModule: Pick<SurfaceModule, 'address' | 'decodeEvent'>
): SentTransaction['events'] {
  requireAuthenticatedReceipt(receipt);
  if (!Array.isArray(receipt.logs)) throw new Error('the receipt carries no logs');
  return receipt.logs
    .map((log) => {
      if (
        !isLog(log) ||
        !/^0x[0-9a-fA-F]{40}$/u.test(log.address) ||
        !/^0x(?:[0-9a-fA-F]{2})*$/u.test(log.data) ||
        !log.topics.every((topic) => /^0x[0-9a-fA-F]{64}$/u.test(topic))
      )
        throw new TypeError('the receipt carries an invalid log');
      return log;
    })
    .filter((log) => log.address.toLowerCase() === surfaceModule.address.toLowerCase())
    .map((log) => surfaceModule.decodeEvent(log));
}

export function surfaceReceipt(
  receipt: SequencerReceiptAnswer,
  surfaceModule: Pick<SurfaceModule, 'address' | 'decodeEvent'>
): SentTransaction {
  requireAuthenticatedReceipt(receipt);
  return {
    hash: receipt.txHash,
    rung: receipt.rung,
    status: receiptStatus(receipt),
    events: receiptEvents(receipt, surfaceModule),
  };
}

export function receiptStatus(receipt: unknown): ReceiptStatus {
  if (!isRecord(receipt) || receipt.status === undefined) return 'pending';
  requireAuthenticatedReceipt(receipt);
  if (receipt.status === '0x1') return 'confirmed';
  if (receipt.status === '0x0') return 'reverted';
  throw new Error('the receipt carries an invalid status');
}

export function parseSurfaceAmount(text: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255)
    throw new RangeError('asset decimals must be an integer from 0 to 255');
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(text);
  if (!match || (match[2]?.length ?? 0) > decimals)
    throw new RangeError('enter an exact non-negative amount in the asset precision');
  return parseUnits(text, decimals);
}

export function parseSurfaceId(text: string, bits = 256): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(text)) throw new RangeError('enter a decimal id');
  const value = BigInt(text);
  if (value >= 1n << BigInt(bits)) throw new RangeError(`the id exceeds ${bits} bits`);
  return value;
}

export function formatField(value: bigint | boolean | string): string {
  return typeof value === 'bigint' ? value.toString(10) : String(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'the request failed';
}

export interface ModuleSend {
  readonly sending: boolean;
  readonly approving: boolean;
  readonly sent: SentTransaction | null;
  readonly error: string | null;
  readonly send: (tx: ModuleTransaction) => Promise<void>;
}

export const SPONSORED_APPROVE_UNSUPPORTED =
  'the allowance approve cannot be sponsored; choose a PAX or SID gas fee for it';

export function useModuleSend(
  surfaceModule: SurfaceModule | null,
  provider: ModuleProvider | null,
  address: string | null,
  fee?: FeeSelection,
  approval?: (owner: string, tx: ModuleTransaction) => Promise<ModuleTransaction | undefined>
): ModuleSend {
  const [sending, setSending] = useState(false);
  const [approving, setApproving] = useState(false);
  const [sent, setSent] = useState<SentTransaction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const send = useCallback(
    async (tx: ModuleTransaction) => {
      if (!surfaceModule || !provider || !address) {
        setError('connect a wallet first');
        return;
      }
      setSending(true);
      setError(null);
      setSent(null);
      try {
        const submit = async (transaction: ModuleTransaction): Promise<SequencerReceiptAnswer> => {
          let receipt: SequencerReceiptAnswer | undefined;
          const direct = async () => {
            receipt = await sendModuleTransactionReceipted(provider, address, transaction);
            return receipt.txHash;
          };
          const hash = fee ? await fee.submit(transaction, direct) : await direct();
          if (receipt) {
            requireAuthenticatedReceipt(receipt);
            return receipt;
          }
          if (fee?.choice !== 'sid_sponsored')
            throw new Error('the module send returned no sequencer receipt');
          const sponsoredReceipt = await waitForSequencerReceipt(
            (method, params) => provider.request({ method, params }),
            hash,
            { rung: 'receipted' }
          );
          requireAuthenticatedReceipt(sponsoredReceipt);
          matchReceiptTransaction(sponsoredReceipt, address, transaction);
          const status = receiptStatus(sponsoredReceipt);
          if (status !== 'pending') fee.settle(status);
          return sponsoredReceipt;
        };
        const approve = approval ? await approval(address, tx) : undefined;
        if (approve) {
          if (fee?.choice === 'sid_sponsored') throw new Error(SPONSORED_APPROVE_UNSUPPORTED);
          if (alive.current) setApproving(true);
          const approved = await submit(approve);
          if (receiptStatus(approved) !== 'confirmed')
            throw new Error(`the approve ${approved.txHash} did not confirm`);
          if (alive.current) setApproving(false);
        }
        const receipt = await submit(tx);
        if (!alive.current) return;
        setSent(surfaceReceipt(receipt, surfaceModule));
      } catch (cause) {
        if (alive.current) setError(errorMessage(cause));
      } finally {
        if (alive.current) {
          setSending(false);
          setApproving(false);
        }
      }
    },
    [surfaceModule, provider, address, fee, approval]
  );

  return { sending, approving, sent, error, send };
}

export interface FeeSelection {
  readonly choice: FeeChoiceId;
  readonly setChoice: (choice: FeeChoiceId) => void;
  readonly feeDenom: string | null;
  readonly preferenceRung: SequencerRung | null;
  readonly denomError: string | null;
  readonly updating: boolean;
  readonly blocked: string | null;
  readonly applyPreference: () => Promise<void>;
  readonly sponsored: SponsoredSelection;
  readonly prepare: (tx: ModuleTransaction, maximum: bigint, gasCost: bigint) => Promise<void>;
  readonly approve: () => void;
  readonly cancel: () => void;
  readonly recover: () => Promise<void>;
  readonly settle: (status: 'confirmed' | 'reverted') => void;
  readonly submit: (tx: ModuleTransaction, direct: () => Promise<string>) => Promise<string>;
}

export const SPONSORED_UNAVAILABLE = 'the gas station quote service is not configured for this app';

export function feeBlocked(choice: FeeChoiceId, feeDenom: string | null): string | null {
  if (feeDenom === null) return 'the current fee token is not known yet';
  if (choice === 'sid_sponsored') return null;
  if (choice === 'sid_native' && feeDenom !== SIDIORA_FEE_DENOM)
    return `set ${SIDIORA_FEE_DENOM} as the fee token first`;
  if (choice === 'pax_gas' && feeDenom !== '') return 'clear the fee token preference first';
  return null;
}

export interface SponsoredSelection {
  readonly phase:
    | 'idle'
    | 'quoting'
    | 'quoted'
    | 'approved'
    | 'signing'
    | 'submitted'
    | 'recovering'
    | 'confirmed'
    | 'reverted'
    | 'cancelled'
    | 'unknown'
    | 'refused';
  readonly batch?: SponsoredBatch;
  readonly consent?: SponsoredConsent;
  readonly relayerSignature?: string;
  readonly digest?: string;
  readonly reason?: string;
  readonly txHash?: string;
}

function sponsoredReason(cause: unknown): string {
  return cause instanceof GasStationError
    ? `${cause.refusal.code}:${cause.refusal.field}`
    : errorMessage(cause);
}
function sameCalls(batch: SponsoredBatch, tx: ModuleTransaction): boolean {
  return (
    batch.calls.length === 1 &&
    batch.calls[0]?.to.toLowerCase() === tx.to.toLowerCase() &&
    batch.calls[0]?.data.toLowerCase() === tx.data.toLowerCase() &&
    batch.calls[0]?.value === tx.value
  );
}

export async function authenticatedSponsoredPhase(
  provider: ModuleProvider | null,
  report: Pick<SponsoredSubmissionEvidence, 'status' | 'tx_hash'>
): Promise<SponsoredSelection['phase']> {
  if (report.status === 'pending') return 'submitted';
  if (report.status === 'cancelled') return 'cancelled';
  if (!provider || !report.tx_hash) throw new Error('the sponsored result carries no transaction');
  const receipt = await waitForSequencerReceipt(
    (method, params) => provider.request({ method, params }),
    report.tx_hash,
    { rung: 'receipted' }
  );
  const status = receiptStatus(receipt);
  if (status === 'pending' || status !== report.status)
    throw new Error('the sponsored result differs from the authenticated receipt');
  return status;
}

export function useFeeSelection(
  provider: ModuleProvider | null,
  address: string | null
): FeeSelection {
  const [choice, changeChoice] = useState<FeeChoiceId>('pax_gas');
  const connection = useWallet();
  const [sponsored, setSponsored] = useState<SponsoredSelection>({ phase: 'idle' });
  const sponsoredRef = useRef(sponsored);
  sponsoredRef.current = sponsored;
  const generation = useRef(0);
  const pendingAbort = useRef<AbortController | null>(null);
  const stationRef = useRef<GasStationModule | null>(null);
  const publish = (value: SponsoredSelection) => {
    sponsoredRef.current = value;
    setSponsored(value);
  };
  const [feeDenom, setFeeDenom] = useState<string | null>(null);
  const [preferenceRung, setPreferenceRung] = useState<SequencerRung | null>(null);
  const [denomError, setDenomError] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const surfaceModule = useMemo(() => (provider ? feeToken(provider) : null), [provider]);

  const read = useCallback(async () => {
    if (!surfaceModule || !address) return;
    try {
      const denom = await surfaceModule.getFeeDenom(address);
      setFeeDenom(denom);
      setDenomError(null);
    } catch (cause) {
      setDenomError(errorMessage(cause));
    }
  }, [surfaceModule, address]);

  useEffect(() => {
    setFeeDenom(null);
    setPreferenceRung(null);
    void read();
  }, [read]);

  const applyPreference = useCallback(
    async function applyPreference() {
      if (!surfaceModule || !provider || !address || choice === 'sid_sponsored') return;
      const tx =
        choice === 'sid_native'
          ? surfaceModule.setFeeDenom(SIDIORA_FEE_DENOM)
          : surfaceModule.clearFeeDenom();
      setUpdating(true);
      setPreferenceRung(null);
      try {
        const receipt = await sendModuleTransactionReceipted(provider, address, tx);
        setPreferenceRung(receipt.rung);
        if (receiptStatus(receipt) !== 'confirmed')
          throw new Error('the fee token preference was not applied');
        await read();
      } catch (cause) {
        setDenomError(errorMessage(cause));
      } finally {
        setUpdating(false);
      }
    },
    [surfaceModule, provider, address, choice, read]
  );

  const station = useCallback((): GasStationModule => {
    if (!provider || !address || connection.mode !== 'embedded')
      throw new GasStationError({ code: 'refused', field: 'safe_first_delegation' });
    if (stationRef.current) return stationRef.current;
    const gatewayUrl = process.env.NEXT_PUBLIC_PAXEER_WALLET_API;
    const sponsor = process.env.NEXT_PUBLIC_PAXEER_GAS_SPONSOR;
    const paymaster = process.env.NEXT_PUBLIC_PAXEER_GAS_PAYMASTER;
    if (!gatewayUrl || !sponsor || !paymaster)
      throw new GasStationError({ code: 'unavailable', field: 'station_configuration' });
    stationRef.current = gasStation(provider, {
      gatewayUrl,
      chainId: BigInt(PAXEER_CHAIN_ID),
      sponsor,
      paymaster,
    });
    return stationRef.current;
  }, [provider, address, connection.mode]);
  const cancel = useCallback(() => {
    pendingAbort.current?.abort();
    const phase = sponsoredRef.current.phase;
    ++generation.current;
    publish({
      ...sponsoredRef.current,
      phase:
        phase === 'signing' ||
        phase === 'submitted' ||
        phase === 'recovering' ||
        phase === 'unknown'
          ? 'unknown'
          : 'cancelled',
      reason: phase === 'signing' ? 'submission_status_unknown' : 'cancelled:consent',
    });
  }, []);
  useEffect(() => {
    ++generation.current;
    pendingAbort.current?.abort();
    stationRef.current = null;
    publish({ phase: 'idle' });
    const invalidate = () => {
      ++generation.current;
      pendingAbort.current?.abort();
      stationRef.current = null;
      publish({ phase: 'refused', reason: 'refused:session_changed' });
    };
    connection.wallet?.on('accountsChanged', invalidate);
    connection.wallet?.on('chainChanged', invalidate);
    connection.wallet?.on('disconnect', invalidate);
    return () => {
      ++generation.current;
      pendingAbort.current?.abort();
      connection.wallet?.off('accountsChanged', invalidate);
      connection.wallet?.off('chainChanged', invalidate);
      connection.wallet?.off('disconnect', invalidate);
    };
  }, [provider, address, connection.identity?.id, connection.wallet]);
  const recover = useCallback(async () => {
    if (!address) return;
    const ticket = ++generation.current;
    const previous = sponsoredRef.current;
    let retainedFound = false;
    publish({ ...previous, phase: 'recovering' });
    try {
      const client = station();
      const retained = await client.pending(address);
      if (!retained) {
        if (ticket === generation.current) publish({ phase: 'idle' });
        return;
      }
      retainedFound = true;
      const report = await client.resume(retained.batch, retained.relayerSignature);
      const phase = await authenticatedSponsoredPhase(provider, report);
      if (ticket === generation.current)
        publish({
          phase,
          batch: retained.batch,
          relayerSignature: retained.relayerSignature,
          digest: client.digest(retained.batch),
          ...(report.tx_hash ? { txHash: report.tx_hash } : {}),
        });
    } catch (cause) {
      if (ticket === generation.current)
        publish({
          ...previous,
          phase:
            retainedFound || ['signing', 'submitted', 'unknown'].includes(previous.phase)
              ? 'unknown'
              : 'refused',
          reason: sponsoredReason(cause),
        });
    }
  }, [address, station, provider]);
  useEffect(() => {
    if (choice === 'sid_sponsored') void recover();
  }, [choice, recover]);
  const prepare = useCallback(
    async (tx: ModuleTransaction, maximum: bigint, gasCost: bigint) => {
      if (!address) return;
      if (['signing', 'submitted', 'recovering', 'unknown'].includes(sponsoredRef.current.phase)) {
        if (sponsoredRef.current.batch && !sameCalls(sponsoredRef.current.batch, tx)) {
          pendingAbort.current?.abort();
          ++generation.current;
          publish({
            ...sponsoredRef.current,
            phase: 'unknown',
            reason: 'refused:construction_changed',
          });
        }
        return;
      }
      pendingAbort.current?.abort();
      const abort = new AbortController();
      pendingAbort.current = abort;
      const ticket = ++generation.current;
      publish({ phase: 'quoting' });
      const call = Object.freeze({ to: tx.to, data: tx.data, value: tx.value });
      try {
        const client = station();
        const outstanding = await client.pending(address);
        if (outstanding) {
          await recover();
          return;
        }
        if (!provider) throw new GasStationError({ code: 'unavailable', field: 'provider' });
        const did = await boundDid(provider, address);
        const nonce = await client.batchNonce(address);
        const answer = await client.requestQuote(
          { account: address, did, nonce, calls: [call], maxTokenAmount: maximum, gasCost },
          { signal: abort.signal }
        );
        const batch: SponsoredBatch = Object.freeze({
          chainId: client.config.chainId,
          account: address.toLowerCase(),
          nonce,
          calls: Object.freeze([call]),
          quote: Object.freeze(answer.quote),
        });
        if (ticket === generation.current)
          publish({
            phase: 'quoted',
            batch,
            relayerSignature: answer.relayerSignature,
            digest: client.digest(batch),
          });
      } catch (cause) {
        if (ticket === generation.current)
          publish({ phase: 'refused', reason: sponsoredReason(cause) });
      }
    },
    [address, provider, station, recover]
  );
  const approve = useCallback(() => {
    const current = sponsoredRef.current;
    if (
      current.phase !== 'quoted' ||
      !current.batch ||
      current.batch.quote.deadline <= BigInt(Math.floor(Date.now() / 1000))
    ) {
      publish({ ...current, phase: 'refused', reason: 'expired_quote:deadline' });
      return;
    }
    publish({ ...current, phase: 'approved' });
  }, []);
  const settle = useCallback(function settle(status: 'confirmed' | 'reverted') {
    publish({ ...sponsoredRef.current, phase: status });
  }, []);
  const submit = useCallback(
    async function submit(tx: ModuleTransaction, direct: () => Promise<string>): Promise<string> {
      if (choice !== 'sid_sponsored') {
        const blocked = feeBlocked(choice, feeDenom);
        if (blocked) throw new Error(blocked);
        return direct();
      }
      const current = sponsoredRef.current;
      const client = station();
      if (!current.batch || !current.relayerSignature || !sameCalls(current.batch, tx))
        throw new GasStationError({ code: 'refused', field: 'construction_changed' });
      if (current.phase === 'unknown' || current.phase === 'submitted') {
        const retained = await client.pending(address!);
        if (!retained || client.digest(retained.batch) !== client.digest(current.batch)) {
          publish({ phase: 'idle' });
          throw new GasStationError({ code: 'refused', field: 'quote_required' });
        }
        const report = await client.resume(current.batch, current.relayerSignature);
        const phase = await authenticatedSponsoredPhase(provider, report);
        publish({
          ...current,
          phase,
          ...(report.tx_hash ? { txHash: report.tx_hash } : {}),
        });
        if (!report.tx_hash)
          throw new GasStationError({ code: 'unavailable', field: 'submission_pending' });
        return report.tx_hash;
      }
      if (current.phase !== 'approved')
        throw new GasStationError({ code: 'refused', field: 'consent' });
      if (current.batch.quote.deadline <= BigInt(Math.floor(Date.now() / 1000))) {
        publish({ ...current, phase: 'refused', reason: 'expired_quote:deadline' });
        throw new GasStationError({ code: 'expired_quote', field: 'deadline' });
      }
      const digest = client.digest(current.batch);
      if (current.digest !== digest)
        throw new GasStationError({ code: 'refused', field: 'construction_changed' });
      const ticket = ++generation.current;
      const abort = new AbortController();
      pendingAbort.current = abort;
      publish({ ...current, phase: 'signing' });
      try {
        const hash = await client.submitFirstUse(current.batch, current.relayerSignature, {
          signal: abort.signal,
          confirm: (consent) => {
            const value = sponsoredRef.current;
            return (
              ticket === generation.current &&
              !abort.signal.aborted &&
              value.phase === 'signing' &&
              consent.batchDigest === digest &&
              consent.account === address?.toLowerCase() &&
              sameCalls(current.batch!, tx)
            );
          },
        });
        if (ticket === generation.current)
          publish({ ...current, phase: 'submitted', txHash: hash });
        return hash;
      } catch (cause) {
        let pending = false;
        try {
          pending = (await client.pending(address!)) !== null;
        } catch {
          pending = true;
        }
        if (ticket === generation.current)
          publish({
            ...current,
            phase: pending
              ? 'unknown'
              : cause instanceof GasStationError && cause.refusal.code === 'cancelled'
                ? 'cancelled'
                : 'refused',
            reason: sponsoredReason(cause),
          });
        throw cause;
      }
    },
    [choice, feeDenom, station, address, provider]
  );
  const setChoice = useCallback(
    (next: FeeChoiceId) => {
      if (
        next !== choice &&
        ['signing', 'submitted', 'recovering', 'unknown'].includes(sponsoredRef.current.phase)
      ) {
        publish({ ...sponsoredRef.current, reason: 'refused:submission_pending' });
        return;
      }
      if (next !== choice) cancel();
      changeChoice(next);
    },
    [choice, cancel]
  );
  const blocked =
    choice === 'sid_sponsored'
      ? sponsored.phase === 'approved' ||
        sponsored.phase === 'submitted' ||
        sponsored.phase === 'unknown'
        ? null
        : (sponsored.reason ?? 'Approve the exact SID quote before sending.')
      : feeBlocked(choice, feeDenom);
  return {
    choice,
    setChoice,
    feeDenom,
    preferenceRung,
    denomError,
    updating,
    blocked,
    applyPreference,
    sponsored,
    prepare,
    approve,
    cancel,
    recover,
    settle,
    submit,
  };
}

const GRANT_LOOKUP_ABI = parseAbi([
  'function getLayerXDid(address addr) view returns (bytes32 didPublicKey, string did)',
]);
const PAYER_GRANT_ISSUED = toEventSelector('PayerGrantIssued(bytes32)');
const ZERO_WORD: Hex = `0x${'0'.repeat(64)}`;
const REFUSED_CAPS = {
  state: 'refused',
  reason: 'The account or its evidence was refused.',
} satisfies WalletCapsState;
const NO_FINALISED_CHECKPOINT = {
  state: 'unavailable',
  reason: 'consensus_unavailable',
} satisfies WalletCapsState;
export const GRANT_LOG_WINDOW = 10_000n;
export const GRANT_LOG_BATCH = 8;
// At most 1024 windows (10.24M blocks above the floor, 128 sequential batches); a longer history is reported unavailable, never partial.
export const GRANT_LOG_WINDOW_CEILING = 1024n;
const HASH = /^0x[0-9a-fA-F]{64}$/u;

export function earliestLiveExpiry(
  grants: readonly Pick<WebPayerGrant, 'expiration' | 'revoked'>[],
  nowSeconds: bigint
): bigint | null {
  let earliest: bigint | null = null;
  for (const grant of grants) {
    if (
      !grant.revoked &&
      grant.expiration > nowSeconds &&
      (earliest === null || grant.expiration < earliest)
    ) {
      earliest = grant.expiration;
    }
  }
  return earliest;
}

export function capsRefreshDelay(expiresAt: string, nowMs: number): number | null {
  const remaining = BigInt(expiresAt) * 1000n - BigInt(nowMs);
  return remaining <= 0n ? null : Math.min(60_000, Number(remaining));
}

async function view(provider: ModuleProvider, to: string, data: Hex): Promise<Hex> {
  return (await ethCall(provider, to, data)) as Hex;
}

async function layerXDid(
  provider: ModuleProvider,
  address: string
): Promise<readonly [Hex, string]> {
  return decodeFunctionResult({
    abi: GRANT_LOOKUP_ABI,
    functionName: 'getLayerXDid',
    data: await view(
      provider,
      ADDR_PRECOMPILE_ADDRESS,
      encodeFunctionData({
        abi: GRANT_LOOKUP_ABI,
        functionName: 'getLayerXDid',
        args: [getAddress(address)],
      })
    ),
  });
}

export async function boundDid(provider: ModuleProvider, address: string): Promise<string> {
  const [didPublicKey, did] = await layerXDid(provider, address);
  if (didPublicKey === ZERO_WORD) throw new GasStationError({ code: 'refused', field: 'did' });
  return did;
}

export function decodePayerGrantIssued(log: unknown): readonly [string, string] {
  const hash: unknown = isRecord(log) ? log.transactionHash : undefined;
  if (!isLog(log) || typeof hash !== 'string' || !HASH.test(hash))
    throw new TypeError('invalid grant log');
  const [topic, grantId, ...rest] = log.topics;
  if (
    log.address.toLowerCase() !== LEDGER_PRECOMPILE ||
    topic?.toLowerCase() !== PAYER_GRANT_ISSUED ||
    grantId === undefined ||
    rest.length !== 0 ||
    log.data !== '0x'
  ) {
    throw new TypeError('invalid grant log');
  }
  return [grantId.toLowerCase(), hash.toLowerCase()] as const;
}

export interface SurfaceCapsSnapshot extends WalletCapsSnapshot {
  readonly budgetAvailability: 'available' | 'unavailable';
}

export type SurfaceCapsState =
  | Exclude<WalletCapsState, WalletCapsSnapshot>
  | SurfaceCapsSnapshot
  | {
      readonly state: 'incomplete';
      readonly reason: 'Grant discovery has not covered the finalized block.';
      readonly indexedHeight: string | null;
      readonly finalizedHeight: string;
    }
  | {
      readonly state: 'retired';
      readonly reason: string;
      readonly payment: WebDataPaymentAvailability;
      readonly did: string;
      readonly network_id: number;
      readonly observation: {
        readonly rung: 'committed';
        readonly block_number: string;
        readonly state_root: string;
      };
    };

export async function readGrantCaps(
  provider: ModuleProvider,
  address: string
): Promise<SurfaceCapsState> {
  const chainId = await ethQuantity(provider, 'eth_chainId');
  const head = await provider.request({
    method: 'eth_getBlockByNumber',
    params: ['finalized', false],
  });
  if (head === null) return NO_FINALISED_CHECKPOINT;
  if (
    !isRecord(head) ||
    typeof head.number !== 'string' ||
    !/^0x[0-9a-fA-F]+$/u.test(head.number) ||
    typeof head.stateRoot !== 'string' ||
    !/^0x[0-9a-fA-F]{64}$/u.test(head.stateRoot)
  ) {
    throw new TypeError('invalid block header');
  }
  const observedProvider: ModuleProvider = {
    request: (args) =>
      provider.request(
        args.method === 'eth_call' ? { ...args, params: [args.params?.[0], head.number] } : args
      ),
  };
  const [didPublicKey, did] = await layerXDid(observedProvider, address);
  if (didPublicKey === ZERO_WORD) return REFUSED_CAPS;
  const payment = await webData(observedProvider).paymentAvailability();
  return {
    state: 'retired',
    reason: payment.available
      ? `Payer grants are retired. Web requests are available and pay ${payment.fee} wei as transaction value.`
      : 'Payer grants are retired. Web requests are currently paused.',
    payment,
    did,
    network_id: Number(chainId),
    observation: {
      rung: 'committed',
      block_number: BigInt(head.number).toString(),
      state_root: head.stateRoot.slice(2).toLowerCase(),
    },
  };
}

export function useWebDataCaps(): {
  readonly caps: SurfaceCapsState;
  readonly refreshCaps: () => void;
} {
  const connection = useWallet();
  const { provider, address } = useSurfaceWallet();
  const [revision, setRevision] = useState(0);
  const key = useMemo(
    () => ({}),
    [provider, address, connection.identity?.id, connection.status, revision]
  );
  const [retained, setRetained] = useState<{ key: object; value: SurfaceCapsState } | null>(null);
  const refreshCaps = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    let alive = true,
      generation = 0,
      inFlight = false;
    const loading = () => setRetained({ key, value: { state: 'loading' } });
    const read = async () => {
      if (inFlight) return;
      if (!provider || !address) {
        setRetained({
          key,
          value: {
            state: 'refused',
            reason: 'Connect an authenticated wallet to read web payment availability.',
          },
        });
        return;
      }
      inFlight = true;
      const request = ++generation;
      loading();
      try {
        const value = await readGrantCaps(provider, address);
        if (alive && request === generation) setRetained({ key, value });
      } catch (cause) {
        const code = isRecord(cause) && typeof cause.code === 'number' ? cause.code : null;
        const refused =
          cause instanceof TypeError ||
          code === 4100 ||
          code === 4200 ||
          code === -32002 ||
          code === -32603;
        if (alive && request === generation)
          setRetained({
            key,
            value: refused
              ? { state: 'refused', reason: 'The account or its evidence was refused.' }
              : { state: 'unavailable', reason: 'consensus_unavailable' },
          });
      } finally {
        inFlight = false;
      }
    };
    const invalidate = () => {
      ++generation;
      loading();
      refreshCaps();
    };
    const message = (...args: unknown[]) => {
      if (isRecord(args[0]) && args[0].type === 'wallet_caps_invalidated') invalidate();
    };
    const wallet = connection.wallet;
    wallet?.on('accountsChanged', invalidate);
    wallet?.on('chainChanged', invalidate);
    wallet?.on('disconnect', invalidate);
    wallet?.on('message', message);
    window.addEventListener('focus', invalidate);
    void read();
    const timer = window.setInterval(() => {
      void read();
    }, 5_000);
    return () => {
      alive = false;
      ++generation;
      window.clearInterval(timer);
      window.removeEventListener('focus', invalidate);
      wallet?.off('accountsChanged', invalidate);
      wallet?.off('chainChanged', invalidate);
      wallet?.off('disconnect', invalidate);
      wallet?.off('message', message);
    };
  }, [key, provider, address, connection.wallet, refreshCaps]);
  const caps: SurfaceCapsState = retained?.key === key ? retained.value : { state: 'loading' };
  useEffect(() => {
    if (caps.state !== 'ready' && caps.state !== 'empty') return undefined;
    const delay = capsRefreshDelay(caps.context.expires_at, Date.now());
    if (delay === null) return undefined;
    const timer = window.setTimeout(refreshCaps, delay);
    return () => window.clearTimeout(timer);
  }, [caps, refreshCaps]);
  return { caps, refreshCaps };
}
