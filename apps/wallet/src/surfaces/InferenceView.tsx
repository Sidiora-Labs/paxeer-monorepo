'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  formatUnits,
  parseAbi,
  decodeEventLog,
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  type Hex,
} from 'viem';
import {
  ethCall,
  sendModuleTransaction,
  type IntentLeg,
  type ModuleProvider,
  type ModuleTransaction,
} from '@sidioralabs/paxeer-wallet';
import {
  fundAsk,
  decodeInferencePeer,
  inferenceId,
  type InferenceRoom,
  type InferencePeer,
} from '../../../../services/agent/sdk/typescript/src/inference_market';
import { Button, ListGroup, TextField } from '@/components/ui';
import { SelectField } from '@/components/ui/controls';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { FeeChoice } from './FeeChoice';
import {
  AmountField,
  BuildError,
  checkField,
  GROUP,
  GROUP_ROW,
  RegionEmpty,
  RegionLoading,
  RegionUnavailable,
  SendButton,
  SentResult,
  SurfaceFrame,
  SurfaceRegion,
  TransactionPreview,
  VALUE_LABEL,
  VALUE_ROW,
  VALUE_TEXT,
  buildOrError,
} from './Surface';
import {
  inferenceRewardSource,
  parseSurfaceAmount,
  useFeeSelection,
  useInferenceAsks,
  readInferenceCredit,
  errorMessage,
  useModuleSend,
  useSurfaceWallet,
  verifyInferenceSettlement,
  type InferenceCredit,
  type InferenceRead,
  type InferenceRewardSource,
  type SurfaceModule,
} from './useSurface';

import { ADDR_PRECOMPILE_ADDRESS } from '@sidioralabs/layerx-sdk/browser';
import { SURFACE_FORM_WORDS as WORDS } from './config';

const STREAM_EVENTS = parseAbi([
  'event AskStreamOpened(bytes32 indexed askRef, bytes32 indexed streamId, address settlementAccount)',
  'event StreamOpened(bytes32 indexed streamId, bytes32 payer, bytes32 streamAccount, bytes32 recipient, bytes32 assetId, uint8 mode, uint128 funding)',
]);
const FUNDING_ABI = parseAbi([
  'function streamOpenForAsk(bytes32 askRef, address settlementAccount, uint256 rate, uint8 rateUnit, uint256 totalCap, bytes32 hostAuthorityKey) returns (bytes32)',
]);

export function buildInferenceFunding(
  room: InferenceRoom,
  askRef: string,
  settlementAddress: string,
  pricePerThousand: string,
  totalCap: string
): ModuleTransaction {
  if (!isAddress(settlementAddress)) throw new Error(WORDS.address);
  if (room.state !== 0) throw new Error('Choose an open room.');
  inferenceId(askRef);
  const ask = room.askStreams.find((entry) => entry.askId === askRef);
  if (!ask || !room.openAsks.includes(askRef)) throw new Error('Choose an open ask in this room.');
  if (ask.stream !== null) throw new Error('This ask already has a funded stream.');
  const price = parseSurfaceAmount(pricePerThousand, 18);
  if (price === 0n || price % 1000n !== 0n)
    throw new Error('Enter a positive price per thousand with at most 15 decimal places.');
  return fundAsk({
    askRef,
    settlementAccount: settlementAddress,
    rate: price / 1000n,
    rateUnit: 1,
    totalCap: parseSurfaceAmount(totalCap, 18),
    hostAuthorityKey: room.hostKey,
  });
}

export function InferenceAskForm({
  rooms,
  provider,
  completedHash,
  children,
}: {
  readonly rooms: readonly InferenceRoom[];
  readonly provider: ModuleProvider | null;
  readonly completedHash?: string;
  readonly children: (
    transaction: ModuleTransaction | null,
    room: InferenceRoom | null
  ) => ReactNode;
}) {
  const [roomId, setRoomId] = useState('');
  const [askRef, setAskRef] = useState('');
  const [settlement, setSettlement] = useState('');
  const [price, setPrice] = useState('');
  const [totalCap, setTotalCap] = useState('');
  const room = rooms.find((entry) => entry.roomId === roomId) ?? null;
  const [settlementCheck, setSettlementCheck] = useState<{
    provider: ModuleProvider;
    account: string;
    address: string;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (completedHash) {
      setAskRef('');
      setRoomId('');
    }
  }, [completedHash]);
  const selectedAsk =
    room?.state === 0 &&
    room.openAsks.includes(askRef) &&
    room.askStreams.some((entry) => entry.askId === askRef && entry.stream === null);
  useEffect(() => {
    if (askRef && !selectedAsk) setAskRef('');
  }, [askRef, selectedAsk]);
  const account = room?.profile.settlementAccount;
  const [settlementRevision, setSettlementRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!provider || !account || !isAddress(settlement)) return;
    const check = async () => {
      const answer = await provider.request({ method: 'px_resolveAccount', params: [settlement] });
      if (
        typeof answer !== 'object' ||
        answer === null ||
        !('evm_address' in answer) ||
        typeof answer.evm_address !== 'string' ||
        !isAddress(answer.evm_address) ||
        !('bound' in answer) ||
        typeof answer.bound !== 'boolean' ||
        !('layerx_account' in answer) ||
        typeof answer.layerx_account !== 'string'
      )
        throw new Error(WORDS.settlementUnavailable);
      if (alive)
        setSettlementCheck({
          provider,
          account,
          address: settlement,
          error:
            answer.evm_address === settlement.toLowerCase() &&
            answer.bound &&
            answer.layerx_account === account
              ? null
              : WORDS.settlementMismatch,
        });
    };
    void check().catch(() => {
      if (alive)
        setSettlementCheck({
          provider,
          account,
          address: settlement,
          error: WORDS.settlementUnavailable,
        });
    });
    return () => {
      alive = false;
    };
  }, [provider, account, settlement, settlementRevision]);
  const checked =
    settlementCheck?.provider === provider &&
    settlementCheck?.account === account &&
    settlementCheck?.address === settlement;
  const settlementError =
    settlement && !isAddress(settlement) ? WORDS.address : checked ? settlementCheck.error : null;
  const settlementReady = checked && settlementError === null;
  const built = useMemo(
    () =>
      buildOrError(() =>
        room && selectedAsk && settlementReady && price && totalCap
          ? buildInferenceFunding(room, askRef, settlement, price, totalCap)
          : null
      ),
    [room, askRef, selectedAsk, settlementReady, settlement, price, totalCap]
  );
  const priceError = checkField(price, (text) => {
    const value = parseSurfaceAmount(text, 18);
    if (value === 0n || value % 1000n !== 0n)
      throw new Error('Enter a positive price per thousand with at most 15 decimal places.');
  });
  const totalCapError = checkField(totalCap, (text) => {
    if (parseSurfaceAmount(text, 18) === 0n)
      throw new RangeError('Invalid inference market quantity');
  });
  const fieldShown = Boolean(priceError || totalCapError || settlementError);
  return (
    <form
      aria-label="Fund an ask"
      onSubmit={(event) => event.preventDefault()}
      className="flex flex-col gap-4"
    >
      {!room && (
        <RegionEmpty>
          {rooms.some(
            (entry) =>
              entry.state === 0 &&
              entry.askStreams.some(
                (ask) => ask.stream === null && entry.openAsks.includes(ask.askId)
              )
          )
            ? WORDS.chooseRoom
            : WORDS.noAsks}
        </RegionEmpty>
      )}
      <SelectField
        label="Model and room"
        name="model"
        value={roomId}
        onChange={(event) => {
          setRoomId(event.target.value);
          setAskRef('');
          setSettlement('');
        }}
        options={[
          { value: '', label: 'Choose a model and room' },
          ...rooms
            .filter((entry) => entry.state === 0)
            .map((entry) => ({
              value: entry.roomId,
              label: `${entry.modelDigest} · ${entry.roomId}`,
            })),
        ]}
      />
      <SelectField
        label="Open ask"
        name="askRef"
        value={askRef}
        onChange={(event) => setAskRef(event.target.value)}
        options={[
          { value: '', label: 'Choose an unfunded ask' },
          ...(room?.askStreams ?? [])
            .filter((entry) => entry.stream === null)
            .map((entry) => ({ value: entry.askId, label: entry.askId })),
        ]}
      />
      {room && (
        <p className={cn('-mt-2 break-all px-1 text-pax-secondary', TYPE.footnote)}>
          Settlement account: {room.profile.settlementAccount}
        </p>
      )}
      <TextField
        label="Settlement wallet address"
        name="settlementAddress"
        autoComplete="off"
        spellCheck={false}
        value={settlement}
        error={settlementError ?? undefined}
        hint={
          settlement && !settlementError && !settlementReady ? WORDS.settlementChecking : undefined
        }
        onChange={(event) => setSettlement(event.target.value)}
      />
      {settlementError === WORDS.settlementUnavailable && (
        <Button
          variant="secondary"
          onClick={() => {
            setSettlementCheck(null);
            setSettlementRevision((value) => value + 1);
          }}
        >
          Try again
        </Button>
      )}
      <AmountField
        label="Price cap per thousand tokens (PAX)"
        name="priceCap"
        value={price}
        error={priceError}
        onChange={setPrice}
      />
      <AmountField
        label="Total cap (PAX)"
        name="totalCap"
        value={totalCap}
        error={totalCapError}
        onChange={setTotalCap}
      />
      <BuildError error={built.error} fieldShown={fieldShown} />
      <TransactionPreview transaction={built.value} />
      {children(built.value, room)}
    </form>
  );
}

const DATA_ROW = 'flex items-start justify-between gap-3';
const DATA_LABEL = 'min-w-0 text-pax-secondary';
const DATA_VALUE = cn(
  'min-w-0 break-all text-right tabular-nums text-pax-primary',
  TYPE.rowSubStrong
);

export function InferenceAskList({ rooms }: { readonly rooms: readonly InferenceRoom[] }) {
  const asks = rooms.flatMap((room) => room.askStreams.map((ask) => ({ room, ask })));
  return (
    <SurfaceRegion label="Inference asks" title="Asks">
      {asks.length === 0 && <RegionEmpty>No open asks.</RegionEmpty>}
      {asks.length > 0 && (
        <ul className={GROUP}>
          {asks.map(({ room, ask }) => (
            <li
              key={`${room.roomId}:${ask.askId}`}
              data-ask={ask.askId}
              className={cn(
                GROUP_ROW,
                'flex min-h-row-tall flex-col justify-center gap-0.5 px-4 py-3'
              )}
            >
              <p className={cn('break-all text-pax-primary', TYPE.body)}>
                Model: {room.modelDigest}
              </p>
              <p className={cn('break-all font-mono text-pax-secondary', TYPE.rowSub)}>
                Ask: {ask.askId}
              </p>
              {ask.stream === null ? (
                <p className={cn('text-pax-secondary', TYPE.rowSub)}>Stream not funded</p>
              ) : (
                <>
                  <p className={cn('break-all font-mono text-pax-secondary', TYPE.rowSub)}>
                    Stream: {ask.streamId}
                  </p>
                  <dl className={cn('mt-2 flex flex-col gap-1', TYPE.rowSub)}>
                    <div className={DATA_ROW}>
                      <dt className={DATA_LABEL}>Stream reading (tokens)</dt>
                      <dd data-field="reading" className={DATA_VALUE}>
                        {ask.stream.cumulativeMeter.toString()}
                      </dd>
                    </div>
                    <div className={DATA_ROW}>
                      <dt className={DATA_LABEL}>Remaining cap (PAX)</dt>
                      <dd data-field="remaining-cap" className={DATA_VALUE}>
                        {formatUnits(ask.stream.totalCap - ask.stream.accruedTotal, 18)}
                      </dd>
                    </div>
                    <div className={DATA_ROW}>
                      <dt className={DATA_LABEL}>Settled (PAX)</dt>
                      <dd data-field="settled" className={DATA_VALUE}>
                        {formatUnits(ask.stream.settledTotal, 18)}
                      </dd>
                    </div>
                    <div className={DATA_ROW}>
                      <dt className={DATA_LABEL}>Status</dt>
                      <dd className={DATA_VALUE}>
                        {ask.stream.closed
                          ? 'Closed'
                          : ask.stream.paused
                            ? 'Paused'
                            : ask.stream.underfunded
                              ? 'Underfunded'
                              : 'Open'}
                      </dd>
                    </div>
                  </dl>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </SurfaceRegion>
  );
}

const EARNING_VALUE = cn(VALUE_TEXT, 'font-mono');

type PeerEarnings =
  | InferenceRead<{
      readonly peer: InferencePeer;
      readonly credit: InferenceRead<InferenceCredit>;
    }>
  | { readonly state: 'empty' };

const DID_ABI = parseAbi([
  'function getLayerXDid(address addr) view returns (bytes32 didPublicKey, string did)',
]);

function usePeerEarnings(
  provider: ModuleProvider | null,
  address: string | null,
  source: InferenceRewardSource | null
) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const key = useMemo(() => ({}), [provider, address, source, revision]);
  const [retained, setRetained] = useState<{ key: object; result: PeerEarnings } | null>(null);
  useEffect(() => {
    if (!provider || !address) return;
    let alive = true;
    let busy = false;
    const abort = new AbortController();
    const read = async () => {
      if (busy) return;
      busy = true;
      try {
        const [publicKey] = decodeFunctionResult({
          abi: DID_ABI,
          functionName: 'getLayerXDid',
          data: (await ethCall(
            provider,
            ADDR_PRECOMPILE_ADDRESS,
            encodeFunctionData({
              abi: DID_ABI,
              functionName: 'getLayerXDid',
              args: [address as Hex],
            })
          )) as Hex,
        });
        const peerKey = inferenceId(publicKey.slice(2));
        const answer = await provider.request({ method: 'px_getInferencePeer', params: [peerKey] });
        if (answer === null) {
          if (alive) setRetained({ key, result: { state: 'empty' } });
          return;
        }
        const peer = decodeInferencePeer(answer);
        if (peer.peerKey !== peerKey) throw new Error(WORDS.earningsUnavailable);
        if (!peer.enrolled) {
          if (alive) setRetained({ key, result: { state: 'empty' } });
          return;
        }
        let credit: InferenceRead<InferenceCredit>;
        try {
          if (!source) throw new Error('Reward views endpoint and market are not configured.');
          credit = {
            state: 'ready',
            value: await readInferenceCredit(source, peer.worker, abort.signal),
          };
        } catch (cause) {
          credit = { state: 'unavailable', reason: errorMessage(cause) };
        }
        if (alive) setRetained({ key, result: { state: 'ready', value: { peer, credit } } });
      } catch {
        if (alive)
          setRetained({ key, result: { state: 'unavailable', reason: WORDS.earningsUnavailable } });
      } finally {
        busy = false;
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 5_000);
    return () => {
      alive = false;
      abort.abort();
      window.clearInterval(timer);
    };
  }, [provider, address, source, key]);
  const earnings: PeerEarnings =
    !provider || !address
      ? { state: 'unavailable', reason: WORDS.earningsUnavailable }
      : retained?.key === key
        ? retained.result
        : { state: 'loading' };
  return { earnings, refresh };
}

export function InferenceEarnings({
  earnings,
  onRetry,
}: {
  readonly earnings: PeerEarnings;
  readonly onRetry?: () => void;
}) {
  return (
    <SurfaceRegion label="Peer earnings" title="Peer earnings">
      {earnings.state === 'loading' ? (
        <RegionLoading rows={3} label="Loading peer earnings…" />
      ) : earnings.state === 'empty' ||
        (earnings.state === 'ready' && !earnings.value.peer.enrolled) ? (
        <RegionEmpty>
          {WORDS.noEarnings}
          <br />
          {WORDS.enrol}
        </RegionEmpty>
      ) : earnings.state === 'unavailable' ? (
        <RegionUnavailable onRetry={onRetry}>{earnings.reason}</RegionUnavailable>
      ) : (
        <div className="flex flex-col gap-4">
          <ListGroup>
            <p className={VALUE_ROW}>
              <span className={VALUE_LABEL}>Peer:</span>{' '}
              <span className={EARNING_VALUE}>{earnings.value.peer.peerKey}</span>
            </p>
            <p className={VALUE_ROW}>
              <span className={VALUE_LABEL}>Enrolled:</span>{' '}
              <span className={VALUE_TEXT}>{earnings.value.peer.enrolled ? 'Yes' : 'No'}</span>
            </p>
            <p className={VALUE_ROW}>
              <span className={VALUE_LABEL}>Faults:</span>{' '}
              <span className={VALUE_TEXT}>{earnings.value.peer.faultCount}</span>
            </p>
          </ListGroup>
          {earnings.value.credit.state === 'loading' ? (
            <RegionLoading rows={4} label="Loading credits…" />
          ) : earnings.value.credit.state === 'unavailable' ? (
            <RegionUnavailable onRetry={onRetry}>{earnings.value.credit.reason}</RegionUnavailable>
          ) : (
            <dl className={GROUP}>
              <div className={VALUE_ROW}>
                <dt className={VALUE_LABEL}>Reward asset</dt>
                <dd className={EARNING_VALUE}>{earnings.value.credit.value.asset}</dd>
              </div>
              <div className={VALUE_ROW}>
                <dt className={VALUE_LABEL}>Credited (base units)</dt>
                <dd data-field="credit" className={VALUE_TEXT}>
                  {earnings.value.credit.value.earned.toString()}
                </dd>
              </div>
              <div className={VALUE_ROW}>
                <dt className={VALUE_LABEL}>Claimed (base units)</dt>
                <dd data-field="claimed" className={VALUE_TEXT}>
                  {earnings.value.credit.value.claimed.toString()}
                </dd>
              </div>
              <div className={VALUE_ROW}>
                <dt className={VALUE_LABEL}>Claimable (base units)</dt>
                <dd data-field="claimable" className={VALUE_TEXT}>
                  {(
                    earnings.value.credit.value.earned - earnings.value.credit.value.claimed
                  ).toString()}
                </dd>
              </div>
            </dl>
          )}
        </div>
      )}
    </SurfaceRegion>
  );
}

function InferenceFunding({
  asks,
  sidRate,
  legs,
  refresh,
}: {
  readonly asks: InferenceRead<readonly InferenceRoom[]>;
  readonly sidRate: string | null;
  readonly legs?: readonly IntentLeg[];
  readonly refresh: () => void;
}) {
  const { provider, address } = useSurfaceWallet();
  const fee = useFeeSelection(provider, address);
  const roomRef = useRef<InferenceRoom | null>(null);
  const retainedRooms = useRef<readonly InferenceRoom[] | null>(null);
  if (asks.state === 'ready') retainedRooms.current = asks.value;
  const rooms = asks.state === 'ready' ? asks.value : retainedRooms.current;
  const surfaceModule = useMemo<SurfaceModule | null>(
    () =>
      provider
        ? {
            address: '0x000000000000000000000000000000000000101b',
            send: (from, tx) => sendModuleTransaction(provider, from, tx),
            decodeEvent: (log) => {
              const decoded = decodeEventLog({
                abi: STREAM_EVENTS,
                data: log.data as Hex,
                topics: [...log.topics] as [Hex, ...Hex[]],
                strict: true,
              });
              return {
                event: decoded.eventName,
                fields: Object.fromEntries(
                  Object.entries(decoded.args).map(([name, value]) => [
                    name,
                    typeof value === 'number' ? BigInt(value) : value,
                  ])
                ),
              };
            },
          }
        : null,
    [provider]
  );
  const approval = useMemo(
    () => async (_owner: string, tx: ModuleTransaction) => {
      const room = roomRef.current;
      if (!provider || !room) throw new Error('Choose a room.');
      const {
        args: [, settlementAddress],
      } = decodeFunctionData({ abi: FUNDING_ABI, data: tx.data as Hex });
      await verifyInferenceSettlement(provider, settlementAddress, room.profile.settlementAccount);
      return undefined;
    },
    [provider]
  );
  const state = useModuleSend(surfaceModule, provider, address, fee, approval);
  useEffect(() => {
    if (state.sent?.status === 'confirmed') refresh();
  }, [state.sent, refresh]);
  return (
    <>
      <SentResult state={state} />
      {asks.state === 'unavailable' && (
        <RegionUnavailable onRetry={refresh}>{asks.reason}</RegionUnavailable>
      )}
      {rooms === null ? (
        asks.state === 'loading' ? (
          <RegionLoading rows={5} label="Loading inference rooms…" />
        ) : null
      ) : (
        <InferenceAskForm
          rooms={rooms}
          provider={provider}
          completedHash={state.sent?.status === 'confirmed' ? state.sent.hash : undefined}
        >
          {(transaction, room) => {
            roomRef.current = room;
            const sendable = asks.state === 'ready' ? transaction : null;
            return (
              <>
                <FeeChoice
                  provider={provider}
                  address={address}
                  transaction={sendable}
                  selection={fee}
                  sidRate={sidRate}
                  legs={legs}
                />
                <SendButton
                  label="Fund ask"
                  missing="Complete the ask"
                  transaction={sendable}
                  blocked={fee.blocked}
                  state={state}
                />
              </>
            );
          }}
        </InferenceAskForm>
      )}
    </>
  );
}

export function InferenceView({
  sidRate = null,
  legs,
  rewardSource,
}: {
  readonly sidRate?: string | null;
  readonly legs?: readonly IntentLeg[];
  readonly rewardSource?: InferenceRewardSource | null;
}) {
  const { provider, address } = useSurfaceWallet();
  const { asks, refresh } = useInferenceAsks(provider, address);
  const source = useMemo(
    () => (rewardSource === undefined ? inferenceRewardSource() : rewardSource),
    [rewardSource]
  );
  const { earnings, refresh: refreshEarnings } = usePeerEarnings(provider, address, source);
  return (
    <SurfaceFrame
      title="Inference"
      connected={provider !== null && address !== null}
      form={
        <InferenceFunding
          key={address}
          asks={asks}
          sidRate={sidRate}
          legs={legs}
          refresh={refresh}
        />
      }
    >
      {asks.state === 'ready' && <InferenceAskList rooms={asks.value} />}
      <InferenceEarnings earnings={earnings} onRetry={refreshEarnings} />
    </SurfaceFrame>
  );
}
