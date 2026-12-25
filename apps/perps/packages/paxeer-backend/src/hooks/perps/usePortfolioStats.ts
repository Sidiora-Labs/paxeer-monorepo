"use client";

import { useEffect, useMemo, useState } from "react";
import { usePerpsWallet } from "./usePerpsWallet";
import { subgraphQuery, POSITIONS_QUERY, rawUint256 } from "./useSubgraph";
import { z } from "zod";
import {
  buildGetAccount,
  buildGetPositionDetails,
  type AccountState,
} from "@paxeer-network/paxeer-backend/core/perps/calls";
import { portfolioFromAccount } from "@paxeer-network/paxeer-backend/core/perps/portfolio";
import {
  mergePositionDetails,
  oneWaveAtATime,
  readPositionDetails,
  type PositionDetailsById,
} from "../../core/perps/positionDetails";
import {
  getEndpointClients,
  getPublicClient,
} from "@paxeer-network/paxeer-backend/core/viem/clients";
import { INDEXER_GRAPHQL } from "@paxeer-network/paxeer-backend/core/perps/config";
import { subscribeStream } from "@paxeer-network/paxeer-backend/core/graphql/client";
import {
  endpointAtBlock,
  readChainOpenPositions,
} from "@paxeer-network/paxeer-backend/core/perps/chainLists";
import { readMarkPriceAtBlock } from "./useQuoter";
import {
  activePoll,
  isPageActive,
  onStreamResync,
  type CancelTask,
} from "@paxeer-network/paxeer-backend/core/net/realtime";

type AccountTotals = Pick<
  AccountState,
  "collateral" | "equityUsd" | "withdrawable"
>;

const EMPTY_ACCOUNT: AccountTotals = {
  collateral: 0n,
  equityUsd: 0n,
  withdrawable: 0n,
};

const portfolioPositionsSchema = z.object({
  positions: z.array(
    z.object({
      positionId: rawUint256,
      userAddress: z.string(),
      marketId: z.number().int().nonnegative(),
      isLong: z.boolean(),
      sizeUsd: rawUint256,
      leverage: rawUint256,
      entryPrice: rawUint256,
      collateralToken: z.string().nullable(),
      collateralAmount: rawUint256,
      collateralUsd: rawUint256,
      status: z.literal("open"),
      openedAt: z.string().nullable(),
      openTxHash: z.string().nullable(),
      market: z.object({ symbol: z.string() }).nullable(),
    }),
  ),
});

export function decodePortfolioPositions(data: unknown) {
  return portfolioPositionsSchema.parse(data).positions;
}

export async function fetchPortfolioPositions(addr: string) {
  return subgraphQuery(
    POSITIONS_QUERY,
    { userAddress: addr },
    decodePortfolioPositions,
  );
}

export interface PortfolioStats {
  equityUsd: number;
  totalVaultUsd: number;
  freeCollateral: number;
  unrealizedPnl: number;
  totalLeverage: number;
  maintenanceMarginUsd: AccountState["maintenanceMarginUsd"] | null;
  isLoading: boolean;
  isAccountLoading: boolean;
  positionsStale: boolean;
  /** The list is empty while an opened position is not read yet, or while one is replaced. */
  positionsAwaited: boolean;
  positions: any[];
}

/* ══════════════════════════════════════════════════════════════════════
   Module-level singleton — one account poller (15s) + one positions
   stream per connected address, shared by all subscribers.
   ══════════════════════════════════════════════════════════════════════ */

interface RawSnapshot {
  positionsStale: boolean;
  positionsAwaited: boolean;
  positions: any[];
  positionsLoaded: boolean;
  account: AccountTotals;
  accountLoaded: boolean;
  accountAddress: string | null;
  maintenanceMarginUsd: AccountState["maintenanceMarginUsd"] | null;
  isLoading: boolean;
  isAccountLoading: boolean;
}

const EMPTY_RAW: RawSnapshot = {
  positionsStale: false,
  positionsAwaited: false,
  positions: [],
  positionsLoaded: false,
  account: EMPTY_ACCOUNT,
  accountLoaded: false,
  accountAddress: null,
  maintenanceMarginUsd: null,
  isLoading: false,
  isAccountLoading: false,
};

let _raw: RawSnapshot = EMPTY_RAW;
let _positionDetails: PositionDetailsById = {};
const _subs = new Set<(s: RawSnapshot) => void>();
let _activeAddress: string | null = null;
interface PortfolioSession {
  address: string;
  liveVersion: number;
  snapshotRequest: number;
  shownRequest: number;
  accountRequest: number;
  requiredBlock?: bigint;
  shownBlock?: bigint;
  openedBlock?: bigint;
  replacing: number;
  retry?: ReturnType<typeof setTimeout>;
  retryDelay?: number;
}
let _session: PortfolioSession | null = null;
let _accountTimer: CancelTask | null = null;
let _resyncCleanup: CancelTask | null = null;
let _posUnsubscribe: (() => void) | null = null;
let _refreshPositionsListener: ((event: Event) => void) | null = null;

// ── Locally-closed position IDs ────────────────────────────────────────
// Tracks positionIds the user closed during this browser session so the
// rows stay hidden in the UI even when:
//   • the user navigates between /perps and /portfolio (component
//     unmount destroys local state — but this Set is module-level)
//   • the user hard-reloads while the indexer hasn't yet processed the
//     close (sessionStorage rehydrates the Set on next load)
//
// Self-healing: each time fresh raw positions arrive from the indexer
// we drop any ID in this Set that the indexer has already removed from
// its result. So the list shrinks naturally once the backend catches up.
const _locallyClosed = new Set<string>();
const _LOCAL_CLOSED_SS_KEY = "perps.locallyClosed.v1";

if (typeof window !== "undefined") {
  try {
    const saved = sessionStorage.getItem(_LOCAL_CLOSED_SS_KEY);
    if (saved)
      JSON.parse(saved).forEach((id: string) => _locallyClosed.add(String(id)));
  } catch {}
}

function _persistLocallyClosed() {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(
      _LOCAL_CLOSED_SS_KEY,
      JSON.stringify([..._locallyClosed]),
    );
  } catch {}
}

function _reconcileLocallyClosed(rawPositions: any[]) {
  if (_locallyClosed.size === 0) return;
  const live = new Set(rawPositions.map((p: any) => String(p.positionId)));
  let changed = false;
  for (const id of [..._locallyClosed]) {
    if (!live.has(id)) {
      _locallyClosed.delete(id);
      changed = true;
    }
  }
  if (changed) _persistLocallyClosed();
}

/**
 * Mark a position as locally closed. Hides it from `usePortfolioStats().positions`
 * everywhere (perps panel, portfolio panel) until the indexer confirms the
 * close and removes it from its result. Persisted to sessionStorage so it
 * survives page reloads.
 */
export function markPositionLocallyClosed(positionId: string | bigint) {
  _locallyClosed.add(String(positionId));
  _persistLocallyClosed();
  _notify();
}

/** Roll back a `markPositionLocallyClosed` call (e.g. on close-tx failure). */
export function unmarkPositionLocallyClosed(positionId: string | bigint) {
  if (_locallyClosed.delete(String(positionId))) {
    _persistLocallyClosed();
    _notify();
  }
}

function _notify() {
  // Spread on every notify so React subscribers always see a new object
  // reference — needed because `markPositionLocallyClosed` doesn't mutate
  // `_raw` itself but still requires consumers to re-derive their filtered
  // positions list.
  const snapshot = { ..._raw };
  _subs.forEach((cb) => cb(snapshot));
}

function _setRaw(patch: Partial<RawSnapshot>) {
  _raw = { ..._raw, ...patch };
  _notify();
}

const _requestPositionDetails = oneWaveAtATime(async () => {
  const session = _session;
  if (!session || !isPageActive()) return;
  const ids = _raw.positions.map((position) => String(position.positionId));
  const details = await readPositionDetails(
    ids,
    (id) => getPublicClient().readContract(buildGetPositionDetails(BigInt(id))),
    _positionDetails,
  );
  if (_session !== session) return;
  _positionDetails = details;
  _notify();
});

async function _fetchAccount(
  session: PortfolioSession,
  blockNumber?: bigint,
): Promise<number | false> {
  const addr = session.address;
  if (!isPageActive()) return false;
  const request = ++session.accountRequest;
  const current = () =>
    _session === session && request === session.accountRequest;
  try {
    const endpoint =
      blockNumber === undefined
        ? undefined
        : await endpointAtBlock(getEndpointClients(), blockNumber);
    const client = endpoint?.client ?? getPublicClient();
    const account = (await client.readContract({
      ...buildGetAccount(addr as `0x${string}`),
      ...(blockNumber === undefined ? {} : { blockNumber }),
    } as any)) as AccountTotals & {
      maintenanceMarginUsd: AccountState["maintenanceMarginUsd"];
    };
    if (!current()) return false;
    _setRaw({
      account,
      accountAddress: addr,
      accountLoaded: true,
      maintenanceMarginUsd: account.maintenanceMarginUsd,
    });
    return portfolioFromAccount(account, _raw.positions).freeCollateral;
  } catch {
    // Preserve the last successful account snapshot. An empty account is a
    // valid result, so resetting to EMPTY_ACCOUNT here would display zeroes
    // during a transient RPC failure.
  } finally {
    if (current()) {
      _setRaw({ isAccountLoading: false });
      _requestPositionDetails();
    }
  }
  return false;
}

const POSITION_CHANGED_QUERY = /* GraphQL */ `
  subscription PositionChanged($userAddress: String!) {
    positionChanged(userAddress: $userAddress) {
      positionId
      marketId
      isLong
      sizeUsd
      leverage
      entryPrice
      collateralToken
      collateralAmount
      collateralUsd
      status
      openedAt
      openTxHash
      market {
        symbol
      }
    }
  }
`;

function eventBlockNumber(event: Event): bigint | undefined {
  const value = (event as CustomEvent<{ blockNumber?: unknown }>).detail
    ?.blockNumber;
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return undefined;
}

async function _fetchPositionsOnce(
  session: PortfolioSession,
  requiredBlock?: bigint,
): Promise<{ positions: any[]; stale: boolean } | null> {
  clearTimeout(session.retry);
  const addr = session.address;
  if (
    requiredBlock !== undefined &&
    (session.requiredBlock === undefined ||
      requiredBlock > session.requiredBlock)
  )
    session.requiredBlock = requiredBlock;
  const blockNumber = session.requiredBlock;
  const liveVersion = session.liveVersion;
  const request = ++session.snapshotRequest;
  const shownAtStart = session.shownRequest;
  // Refreshes can start faster than a read ends. A started read stays good until
  // a later one is shown, otherwise the list waits for the last refresh.
  const current = () =>
    _session === session &&
    session.liveVersion === liveVersion &&
    request > session.shownRequest;
  const newest = () => current() && session.snapshotRequest === request;
  try {
    const [chainResult, indexerResult] = await Promise.allSettled([
      readChainOpenPositions(addr as `0x${string}`, undefined, {
        requiredBlock: blockNumber,
        previous: _raw.positions,
        endpoints: () => getEndpointClients(),
      }),
      fetchPortfolioPositions(addr),
    ]);
    // Session identity invalidates requests across a stop/reopen of the same account.
    if (!current()) return null;
    if (chainResult.status !== "fulfilled") throw chainResult.reason;
    const chainRows = chainResult.value;
    const stale = Boolean(chainRows.stale);
    if (stale) {
      if (!newest()) return null;
    } else {
      // Rows from before the block shown, or before a later transaction, would
      // take the list back.
      if (
        chainRows.blockNumber !== undefined &&
        session.requiredBlock !== undefined &&
        chainRows.blockNumber < session.requiredBlock
      )
        return null;
      session.shownRequest = request;
      session.shownBlock = chainRows.blockNumber;
      if (
        session.openedBlock !== undefined &&
        chainRows.blockNumber !== undefined &&
        chainRows.blockNumber >= session.openedBlock
      )
        session.openedBlock = undefined;
    }
    if (
      chainRows.blockNumber !== undefined &&
      (session.requiredBlock === undefined ||
        chainRows.blockNumber > session.requiredBlock)
    )
      session.requiredBlock = chainRows.blockNumber;
    // A stale answer repeats the rows known when it was asked for. Rows shown
    // since then are newer.
    const positions: any[] =
      stale && session.shownRequest !== shownAtStart
        ? _raw.positions
        : chainRows;
    const indexed =
      indexerResult.status === "fulfilled" ? indexerResult.value : [];
    const indexedById = new Map(
      indexed.map((position) => [String(position.positionId), position]),
    );
    const merged = positions.map((position) => ({
      ...indexedById.get(String(position.positionId)),
      ...position,
      openedAt:
        indexedById.get(String(position.positionId))?.openedAt ??
        position.openedAt,
      openTxHash:
        indexedById.get(String(position.positionId))?.openTxHash ?? null,
    }));
    // The chain is authoritative for whether a position ID still exists.
    // The indexer can lag a close and must not keep a locally hidden ID alive.
    _reconcileLocallyClosed(positions);
    session.retryDelay = undefined;
    _setRaw({
      positions: merged,
      positionsLoaded: true,
      positionsStale: stale,
      positionsAwaited: isAwaiting(session),
      isLoading: false,
    });
    _requestPositionDetails();
    if (stale) {
      session.retry = setTimeout(() => {
        if (newest()) void _fetchPositionsOnce(session);
      }, 750);
    }
    return {
      positions: merged,
      stale,
    };
  } catch {
    if (!newest()) return null;
    // Keep an empty first response in the loading state so a failed chain
    // read never gets rendered as a confirmed "no results" answer.
    _setRaw({ positionsStale: true, isLoading: !_raw.positionsLoaded });
    const delay = session.retryDelay ?? 1_000;
    session.retryDelay = Math.min(delay * 2, 15_000);
    session.retry = setTimeout(() => {
      if (newest()) void _fetchPositionsOnce(session);
    }, delay);
    return null;
  }
}

/**
 * Force-refresh the positions list from the subgraph (HTTP) — used
 * after a close / partial-close / margin / size action when the UI
 * shouldn't have to wait for the WS `positionChanged` push to land.
 *
 * Issues an immediate HTTP fetch and schedules two backoff retries
 * (2 s and 6 s) so we still catch the indexer's state once it has
 * processed the on-chain event, even if it lagged behind our first
 * fetch.
 *
 * Captures the active account session at call time so unmounting or
 * switching accounts mid-flight cancels remaining retries cleanly.
 */
export function refreshPositions(blockNumber?: bigint) {
  const session = _session;
  if (!session) return;
  _fetchPositionsOnce(session, blockNumber);
  for (const delay of [2_000, 6_000]) {
    setTimeout(() => {
      if (_session === session) _fetchPositionsOnce(session, blockNumber);
    }, delay);
  }
}

const isAwaiting = (session: PortfolioSession) =>
  session.openedBlock !== undefined || session.replacing > 0;

/**
 * A reverse closes one position and opens the next. Until the returned function
 * is called, the empty list in between is not the end of the account's positions.
 */
export function holdPositionsForReplacement(): () => void {
  const session = _session;
  if (!session) return () => {};
  session.replacing += 1;
  _setRaw({ positionsAwaited: true });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    session.replacing -= 1;
    if (_session === session)
      _setRaw({ positionsAwaited: isAwaiting(session) });
  };
}

/**
 * An order has filled in this block. Until a read reaches it, an empty list is
 * a list that is behind, not an account without positions.
 */
export function expectOpenedPosition(blockNumber: bigint) {
  const session = _session;
  if (!session) return;
  if (session.shownBlock !== undefined && session.shownBlock >= blockNumber)
    return;
  if (session.openedBlock === undefined || blockNumber > session.openedBlock)
    session.openedBlock = blockNumber;
  _setRaw({ positionsAwaited: true });
}

/** One read of the open positions, at or after a transaction's block. */
export async function readPositionsAt(blockNumber: bigint) {
  return _session ? _fetchPositionsOnce(_session, blockNumber) : null;
}

/** Free collateral as of a transaction's block, false when it cannot be read. */
export async function readFreeCollateralAt(blockNumber: bigint) {
  return _session ? _fetchAccount(_session, blockNumber) : false;
}

/** Read the close's two safety facts from one endpoint selected at its block. */
export async function readClosedStateAt(
  blockNumber: bigint,
  marketId?: bigint,
) {
  const session = _session;
  if (!session || !isPageActive()) return null;
  const deadline = Date.now() + 10_000;
  let candidates = [...getEndpointClients()];
  while (candidates.length > 0 && Date.now() < deadline) {
    const endpoint = await endpointAtBlock(candidates, blockNumber);
    if (!endpoint) return null;
    const client = endpoint.client;
    try {
      const [positions, account, markPrice] = await Promise.all([
        readChainOpenPositions(session.address as `0x${string}`, client, {
          requiredBlock: blockNumber,
          previous: [],
          endpoints: () => [client],
        }),
        client.readContract({
          ...buildGetAccount(session.address as `0x${string}`),
          blockNumber,
        } as any) as Promise<
          AccountTotals & {
            maintenanceMarginUsd: AccountState["maintenanceMarginUsd"];
          }
        >,
        marketId === undefined
          ? Promise.resolve<number | undefined>(undefined)
          : readMarkPriceAtBlock(marketId, blockNumber, client).catch(
              () => undefined,
            ),
      ]);
      // A row that could not be read is missing here; it must not count as closed.
      if (positions.stale) throw new Error("Positions could not be read");
      const freeCollateral = portfolioFromAccount(
        account,
        positions,
      ).freeCollateral;
      return { positions, freeCollateral, markPrice };
    } catch {
      // A node can advertise the block before every call at that block is
      // available. Retry once on another reached endpoint within the close
      // wait budget instead of reporting a false timeout.
      candidates = candidates.filter((candidate) => candidate !== client);
    }
  }
  return null;
}

function refreshAccount() {
  if (_session) void _fetchAccount(_session);
}

function _stopPolling() {
  if (typeof window !== "undefined")
    window.removeEventListener("paxeer-network:transaction", refreshAccount);
  if (typeof window !== "undefined" && _refreshPositionsListener) {
    window.removeEventListener(
      "paxeer-network:transaction",
      _refreshPositionsListener,
    );
    _refreshPositionsListener = null;
  }
  clearTimeout(_session?.retry);
  _session = null;
  if (_accountTimer) {
    _accountTimer();
    _accountTimer = null;
  }
  _resyncCleanup?.();
  _resyncCleanup = null;
  if (_posUnsubscribe) {
    _posUnsubscribe();
    _posUnsubscribe = null;
  }
}

function _startPolling(addr: string) {
  _stopPolling();
  _activeAddress = addr;
  const session: PortfolioSession = {
    address: addr,
    liveVersion: 0,
    snapshotRequest: 0,
    shownRequest: 0,
    accountRequest: 0,
    replacing: 0,
  };
  _session = session;
  _positionDetails = {};
  _raw = { ...EMPTY_RAW, isLoading: true, isAccountLoading: true };
  _notify();
  Promise.all([_fetchAccount(session), _fetchPositionsOnce(session)]).finally(
    () => {
      if (_session === session && !_raw.positionsStale)
        _setRaw({ isLoading: false });
    },
  );
  if (typeof window !== "undefined") {
    window.addEventListener("paxeer-network:transaction", refreshAccount);
    _refreshPositionsListener = (event: Event) => {
      void _fetchPositionsOnce(session, eventBlockNumber(event));
    };
    window.addEventListener(
      "paxeer-network:transaction",
      _refreshPositionsListener,
    );
  }
  _accountTimer = activePoll(
    () => {
      void _fetchAccount(session);
      void _fetchPositionsOnce(session);
    },
    10_000,
    false,
  );
  _resyncCleanup = onStreamResync((url) => {
    if (url === INDEXER_GRAPHQL.wsUrl && _session === session) {
      void _fetchPositionsOnce(session);
      void _fetchAccount(session);
    }
  });
  // Subscribe to positionChanged — server pushes full position list on each change.
  // The initial query above fills the gap while the WS handshake completes.
  _posUnsubscribe = subscribeStream<{ positionChanged: any[] }>({
    endpoint: INDEXER_GRAPHQL,
    query: POSITION_CHANGED_QUERY,
    variables: { userAddress: addr },
    onData: (data) => {
      if (_session !== session) return;
      refreshAccount();
      void _fetchPositionsOnce(session);
    },
  });
}

function _reset() {
  _stopPolling();
  _activeAddress = null;
  _positionDetails = {};
  _raw = EMPTY_RAW;
  _notify();
}

/**
 * Lightweight portfolio stats hook — shared singleton pollers.
 * - Positions from the indexer stream with shared venue detail reads
 * - Account totals: one getAccount(account) read at 0x1015 every 15s, shared
 */
export function usePortfolioStats(): PortfolioStats {
  const { isConnected, address } = usePerpsWallet();
  const [raw, setRaw] = useState<RawSnapshot>(_raw);

  const wantedAddress = isConnected && address ? address : null;

  useEffect(() => {
    _subs.add(setRaw);
    // Sync in case snapshot changed between render and subscribe
    if (raw !== _raw) setRaw(_raw);

    if (wantedAddress) {
      if (_activeAddress !== wantedAddress) _startPolling(wantedAddress);
    } else {
      if (_activeAddress !== null) _reset();
    }

    return () => {
      _subs.delete(setRaw);
      if (_subs.size === 0) _reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedAddress]);

  // Hide IDs the user closed locally until the indexer drops them. The
  // filtering happens here (not in `_setRaw`) so we always keep the raw
  // indexer response intact for reconciliation, while consumers see only
  // positions that should still be open from the user's perspective.
  const visiblePositions = useMemo(
    () =>
      raw.positions.filter(
        (p: any) => !_locallyClosed.has(String(p.positionId)),
      ),
    [raw],
  );

  const totals = useMemo(
    () => portfolioFromAccount(raw.account, visiblePositions),
    [raw.account, visiblePositions],
  );

  return {
    ...totals,
    maintenanceMarginUsd:
      wantedAddress !== null && raw.accountAddress === wantedAddress
        ? raw.maintenanceMarginUsd
        : null,
    isLoading: raw.isLoading,
    isAccountLoading:
      wantedAddress !== null &&
      (raw.isAccountLoading ||
        !raw.accountLoaded ||
        raw.accountAddress !== wantedAddress),
    freeCollateral:
      raw.accountAddress === wantedAddress ? totals.freeCollateral : 0,
    positionsStale: wantedAddress !== null && raw.positionsStale,
    positionsAwaited:
      wantedAddress !== null &&
      raw.positionsAwaited &&
      visiblePositions.length === 0,
    positions: mergePositionDetails(visiblePositions, _positionDetails),
  };
}
