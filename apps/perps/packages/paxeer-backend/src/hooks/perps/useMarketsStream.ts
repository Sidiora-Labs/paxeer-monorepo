"use client";
import { observePrices, interruptPriceReadings } from "../../marketPause";
import {
  sequenceGuard,
  isPageActive,
  scheduleActive,
  watchSocket,
  notifyStreamResync,
  type CancelTask,
} from "@paxeer-network/paxeer-backend/core/net/realtime";

import { getStreamSocketOrigin } from "@paxeer-network/paxeer-backend/core/feeds";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  receiveMarkWindows,
  validMark,
  useMarkOpen,
  useMarkOpens,
  withMarkOpen,
} from "../../core/perps/markWindow";
export {
  useMarkOpen,
  useMarkOpens,
  withMarkOpen,
} from "../../core/perps/markWindow";
import { priceWindowChange } from "../../core/perps/priceWindow";
import { parseFundingRateHourly } from "@paxeer-network/paxeer-backend/core/perps/fundingRate";

/* ══════════════════════════════════════════════════════════════════════
   Dedicated markets aggregate stream (`/ws/markets`).

   This feed exposes two read-only topics:

     · `markets@all`     → every market snapshot as an array, frames
                           emitted whenever any field changes.
     · `markets@totals`  → aggregate protocol stats (24h/7d/30d vol, OI,
                           total trades).

   One multiplexed WebSocket per browser tab — N React subscribers share
   the same socket. Reconnect uses exponential backoff, and subscription
   frames are replayed on every (re)open. Mirrors the pattern used by
   `useSidPaxMarketStream.ts`.
   ══════════════════════════════════════════════════════════════════════ */

// The gateway permits the Hyperpax browser origin; no client secret is shipped.

export const MARKETS_WS_URL = `${getStreamSocketOrigin()}/ws/markets`;

// ── Public types ──────────────────────────────────────────────────────

/**
 * One row from `markets@all`. The wire `last_updated` dates the last trade.
 */
export interface MarketSnapshot {
  symbol: string;
  symbol_full: string;
  price: number | null;
  mark_price: number | null;
  last_price: number | null;
  index_price: number | null;
  /** 24h % change as a percentage number (e.g. 1.23 means +1.23%). */
  change_24h: number | null;
  volume_24h: number;
  open_interest: number;
  /** 8 × the hourly funding rate at 18 decimals (1e18 = 1.0); null before the first settlement or when malformed. */
  funding_8h: bigint | null;
  /** The market's hourly funding rate (perp_funding_rate) at 18 decimals; null before the first settlement or when malformed. */
  perp_funding_rate: bigint | null;
  /** Last settled hourly funding rate at 18 decimals (1e18 = 1.0); null before the first settlement. */
  last_funding_rate_hourly: bigint | null;
  /** Next funding time in whole epoch milliseconds; null when unavailable. */
  perp_next_funding_ms: number | null;
  volume_7d: number;
  volume_30d: number;
  trades_count: number;
  last_updated: number | null;
  /** Local receipt time in ms. Only retained and fallback marks expire by age. */
  price_updated_at: number | null;
  /** The market's index window is separate from the mark window. */
  price_24h: number;
  mark_price_24h: number | null;
  high_24h: number | null;
  low_24h: number | null;
  amount_24h: number;
  reported_volume_24h: number;
  reported_open_interest: number;
}

/**
 * Single payload from the `markets@totals` topic. Frames emit on any
 * aggregate field change, so callers can treat this as a live snapshot.
 */
export interface MarketsTotals {
  total_trades: number;
  volume_24h: number;
  volume_7d: number;
  volume_30d: number;
  total_oi: number;
  /** Epoch ms of the most recent frame. */
  ts: number;
}

export type ConnectionState = "idle" | "connecting" | "open" | "closed";

// ── Internal singleton state ──────────────────────────────────────────

interface MarketsFrame {
  rows: MarketSnapshot[];
  retained: boolean;
}

interface StreamState {
  ws: WebSocket | null;
  frame: MarketsFrame | null;
  marketsBySymbol: Map<string, MarketSnapshot>;
  totals: MarketsTotals | null;
  connection: ConnectionState;

  subsMarkets: Set<() => void>;
  subsTotals: Set<(t: MarketsTotals | null) => void>;
  subsConnection: Set<(c: ConnectionState) => void>;

  reconnectTimer: CancelTask | null;
  reconnectDelay: number;
  pingTimer: ReturnType<typeof setInterval> | null;
  /** Monotonic counter — bumped when either topic is (re)subscribed so we
   *  can detect "we have sent the subscribe frame on this socket". */
  socketEpoch: number;
  /** Whether we've already sent the subscribe frames on the CURRENT open
   *  socket. Reset to `false` on each reconnect. */
  sentSubscribes: boolean;
}

const INITIAL_RECONNECT_DELAY = 500;
const MAX_RECONNECT_DELAY = 60_000;
const RETENTION_MS = 60_000;
const PING_INTERVAL = 25_000;

const state: StreamState = {
  ws: null,
  frame: null,
  marketsBySymbol: new Map(),
  totals: null,
  connection: "idle",
  subsMarkets: new Set(),
  subsTotals: new Set(),
  subsConnection: new Set(),
  reconnectTimer: null,
  reconnectDelay: INITIAL_RECONNECT_DELAY,
  pingTimer: null,
  socketEpoch: 0,
  sentSubscribes: false,
};

let preconnected = false;

/** Start the shared public market socket before the workspace mounts. */
export function preconnectMarketsStream(): void {
  if (typeof window === "undefined") return;
  preconnected = true;
  ensureConnected();
}

export function isMarketsStreamPreconnected(): boolean {
  return preconnected;
}

let hiddenSince: number | undefined;

// Each topic waits for its own replacement. A retry or an open socket
// without data must never restart the deadline.
function retention(clear: () => void) {
  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let receivedAt = 0;
  function reset() {
    clearTimeout(timer);
    deadline = 0;
    receivedAt = Date.now();
  }
  function expire() {
    reset();
    clear();
  }
  return {
    reset,
    expire,
    start() {
      if (deadline) return;
      // A suspended tab can receive the close event only as it wakes up.
      const awaySince = Math.max(receivedAt, hiddenSince ?? Date.now());
      deadline = awaySince + RETENTION_MS;
      timer = setTimeout(expire, Math.max(0, deadline - Date.now()));
    },
    resume() {
      // A suspended page may have run neither its close nor its timer.
      if (Date.now() >= (deadline || receivedAt + RETENTION_MS)) expire();
    },
  };
}

function publishFrame(frame: MarketsFrame | null) {
  state.frame = frame;
  state.subsMarkets.forEach((notify) => notify());
}

const marketsRetention = retention(() => {
  state.marketsBySymbol.clear();
  publishFrame(null);
});
const totalsRetention = retention(() => {
  state.totals = null;
  state.subsTotals.forEach((cb) => cb(null));
});

function checkVisibility() {
  if (document.hidden) {
    hiddenSince = Date.now();
    return;
  }
  hiddenSince = undefined;
  if (state.frame) marketsRetention.resume();
  if (state.totals) totalsRetention.resume();
}

function setConnection(next: ConnectionState) {
  if (next === "closed" || next === "idle") interruptPriceReadings();
  if (next === "closed") {
    if (state.frame && !state.frame.retained) {
      marketsRetention.start();
      publishFrame({ ...state.frame, retained: true });
    }
    if (state.totals) totalsRetention.start();
  } else if (next === "idle") {
    marketsRetention.expire();
    totalsRetention.expire();
    hiddenSince = undefined;
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", checkVisibility);
  }
  if (state.connection === next) return;
  state.connection = next;
  state.subsConnection.forEach((cb) => {
    try {
      cb(next);
    } catch {
      /* ignore */
    }
  });
}

/** Merge a single subscribed market without dropping the rest of the catalog. */
export function applyMarketUpdate(symbol: string, data: unknown): void {
  if (!state.frame || state.frame.retained) return;
  const [row] = normalizeMarketsFrame([data]);
  if (!row || row.symbol !== symbol || !state.marketsBySymbol.has(symbol))
    return;
  receiveMarkWindows([data], "market");
  observePrices([data as { symbol: string }], false);
  state.marketsBySymbol.set(symbol, row);
  const rows = state.frame.rows.map((current) =>
    current.symbol === symbol ? row : current,
  );
  publishFrame({ rows, retained: false });
}

function ensureConnected(): void {
  if (typeof window === "undefined") return;
  // Even a closing socket still owns the close event that retires its prices.
  if (state.ws || state.reconnectTimer) return;
  connect();
}

function connect(): void {
  if (process.env.NEXT_PUBLIC_DISABLE_REALTIME_FOR_RENDER === "1") return;
  if (!isPageActive()) {
    scheduleReconnect();
    return;
  }
  if (typeof window === "undefined") return;
  setConnection("connecting");
  state.socketEpoch += 1;
  state.sentSubscribes = false;

  let ws: WebSocket;
  try {
    ws = new WebSocket(MARKETS_WS_URL);
  } catch {
    scheduleReconnect();
    return;
  }
  state.ws = ws;
  document.addEventListener("visibilitychange", checkVisibility);
  watchSocket(
    ws,
    () => {
      state.reconnectDelay = INITIAL_RECONNECT_DELAY;
    },
    undefined,
    true,
  );

  ws.addEventListener("open", () => {
    if (state.ws !== ws) return;
    notifyStreamResync(MARKETS_WS_URL);
    setConnection("open");
    sendSubscribes();
    if (!state.pingTimer) {
      state.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ event: "ping" }));
          } catch {
            /* ignore */
          }
        }
      }, PING_INTERVAL);
    }
  });

  const acceptSequence = sequenceGuard();
  ws.addEventListener("message", (ev) => {
    if (state.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
    let msg: unknown;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (!acceptSequence(msg)) {
      ws.close(4000, "sequence-gap");
      return;
    }
    if (!msg || typeof msg !== "object") return;

    const topic = (msg as { topic?: string }).topic;
    const data = (msg as { data?: unknown }).data;
    const tsRaw = (msg as { ts?: number }).ts;
    const ts = typeof tsRaw === "number" ? tsRaw : Date.now();

    if (topic === "markets@all" && Array.isArray(data)) {
      const rows = normalizeMarketsFrame(data);
      receiveMarkWindows(data, "market");
      observePrices(data);
      marketsRetention.reset();
      state.marketsBySymbol = new Map(rows.map((r) => [r.symbol, r]));
      publishFrame({ rows, retained: false });
      return;
    }

    if (topic === "markets@totals" && data && typeof data === "object") {
      const t = normalizeTotals(data, ts);
      if (t) {
        totalsRetention.reset();
        state.totals = t;
        state.subsTotals.forEach((cb) => {
          try {
            cb(t);
          } catch {
            /* ignore */
          }
        });
      }
      return;
    }

    // Control frames: welcome / subscribed / unsubscribed / pong / error
    // are informational only. Explicitly ignore.
  });

  const onClosed = () => {
    if (state.ws !== ws) return;
    if (state.pingTimer) {
      clearInterval(state.pingTimer);
      state.pingTimer = null;
    }
    state.ws = null;
    state.sentSubscribes = false;
    setConnection("closed");
    scheduleReconnect();
  };
  ws.addEventListener("close", onClosed);
  ws.addEventListener("error", () => {
    // `close` will fire next — handle reconnect there so we don't
    // double-schedule.
  });
}

function sendSubscribes(): void {
  const ws = state.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (state.sentSubscribes) return;
  try {
    ws.send(JSON.stringify({ event: "subscribe", topic: "markets@all" }));
    ws.send(JSON.stringify({ event: "subscribe", topic: "markets@totals" }));
    state.sentSubscribes = true;
  } catch {
    // Socket closed mid-send — the reconnect handler will retry on the
    // next `open`.
  }
}

function scheduleReconnect(): void {
  if (state.reconnectTimer) return;
  // Only reconnect if at least one consumer is still listening.
  if (
    state.subsMarkets.size === 0 &&
    state.subsTotals.size === 0 &&
    state.subsConnection.size === 0
  ) {
    return;
  }
  const delay = state.reconnectDelay;
  state.reconnectTimer = scheduleActive(
    () => {
      state.reconnectTimer = null;
      state.reconnectDelay = Math.min(
        MAX_RECONNECT_DELAY,
        state.reconnectDelay * 2,
      );
      connect();
    },
    delay,
    MARKETS_WS_URL,
  );
}

function teardownIfIdle(): void {
  if (
    state.subsMarkets.size > 0 ||
    state.subsTotals.size > 0 ||
    state.subsConnection.size > 0
  ) {
    return;
  }
  if (state.reconnectTimer) {
    state.reconnectTimer();
    state.reconnectTimer = null;
  }
  if (state.pingTimer) {
    clearInterval(state.pingTimer);
    state.pingTimer = null;
  }
  const ws = state.ws;
  state.ws = null;
  if (
    ws &&
    (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)
  ) {
    try {
      ws.close(1000, "no-subscribers");
    } catch {
      /* ignore */
    }
  }
  state.reconnectDelay = INITIAL_RECONNECT_DELAY;
  setConnection("idle");
}

// ── Normalisers ───────────────────────────────────────────────────────

function num(v: unknown): number {
  // Omitted optional metrics retain the feed's unavailable zero value. Present
  // values must be numbers or decimal strings; coercing null, booleans, arrays,
  // empty strings or invalid text would turn corrupt data into a valid zero.
  if (v === undefined) return 0;
  if (
    typeof v !== "number" &&
    (typeof v !== "string" || !/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v))
  )
    return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * A venue funding rate (`last_funding_rate_hourly`, `funding_8h` or
 * `perp_funding_rate`) at 18 decimals. Absent (null or
 * missing) is null, never zero; anything present that is not an exact
 * decimal string throws.
 */
export function parseVenueFundingHourly(v: unknown): bigint | null {
  if (v === null || v === undefined) return null;
  return parseFundingRateHourly(v as string);
}

const FUNDING_WARN_INTERVAL_MS = 60_000;
const fundingWarnedAt = new Map<string, number>();

/**
 * One market's venue funding field: a malformed value is that market's funding
 * unavailable (null), with at most one console.warn per symbol and field per
 * minute, so one bad row never drops the rest of a frame or ticker map.
 */
export function marketFundingHourly(
  symbol: string,
  field: string,
  v: unknown,
): bigint | null {
  try {
    return parseVenueFundingHourly(v);
  } catch {
    const key = `${symbol}\u0000${field}`;
    const now = Date.now();
    const last = fundingWarnedAt.get(key);
    if (last === undefined || now - last >= FUNDING_WARN_INTERVAL_MS) {
      fundingWarnedAt.set(key, now);
      console.warn(
        `perps: ${symbol} ${field} is not an exact decimal string (${String(v)}); its funding is shown as unavailable`,
      );
    }
    return null;
  }
}

export function normalizeMarket(
  raw: unknown,
  receivedAt = Date.now(),
): MarketSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const symbol = typeof r.symbol === "string" ? r.symbol : null;
  if (!symbol) return null;
  const rawPrice = r.price == null ? null : num(r.price);
  const price = rawPrice !== null && rawPrice <= 0 ? null : rawPrice;
  const price24h = r.price_24h == null ? 0 : num(r.price_24h);
  if (!Number.isFinite(price24h)) return null;
  const mark = validMark(num(r.perp_mark_price));
  const open = validMark(r.mark_price_24h);
  const snapshot: MarketSnapshot = {
    symbol,
    symbol_full: typeof r.symbol_full === "string" ? r.symbol_full : symbol,
    price,
    mark_price: mark,
    mark_price_24h: open,
    last_price: num(r.last_price) > 0 ? num(r.last_price) : null,
    index_price: r.perp_index_price == null ? null : num(r.perp_index_price),
    change_24h: priceWindowChange(mark, open),
    volume_24h: num(r.volume_24h),
    open_interest: num(r.open_interest),
    funding_8h: marketFundingHourly(symbol, "funding_8h", r.funding_8h),
    perp_funding_rate: marketFundingHourly(
      symbol,
      "perp_funding_rate",
      r.perp_funding_rate,
    ),
    last_funding_rate_hourly: marketFundingHourly(
      symbol,
      "last_funding_rate_hourly",
      r.last_funding_rate_hourly,
    ),
    perp_next_funding_ms:
      typeof r.perp_next_funding_ms === "number" &&
      Number.isSafeInteger(r.perp_next_funding_ms) &&
      r.perp_next_funding_ms > 0
        ? r.perp_next_funding_ms
        : null,
    volume_7d: num(r.volume_7d),
    volume_30d: num(r.volume_30d),
    trades_count: num(r.trades_count),
    last_updated: r.last_updated == null ? null : num(r.last_updated),
    price_updated_at: receivedAt,
    price_24h: price24h > 0 ? price24h : 0,
    high_24h: num(r.high_24h) > 0 ? num(r.high_24h) : null,
    low_24h: num(r.low_24h) > 0 ? num(r.low_24h) : null,
    amount_24h: num(r.perp_volume_24h_contracts),
    reported_volume_24h: num(r.volume_24h),
    reported_open_interest: num(r.open_interest),
  };
  for (const [field, value] of Object.entries(snapshot)) {
    if (
      typeof value === "number" &&
      (!Number.isFinite(value) || (field !== "change_24h" && value < 0))
    )
      return null;
  }
  return snapshot;
}

/** Every market of one markets@all frame; each row parses on its own, so a malformed row never drops its siblings. */
export function normalizeMarketsFrame(data: unknown[]): MarketSnapshot[] {
  const receivedAt = Date.now();
  return data
    .map((raw) => normalizeMarket(raw, receivedAt))
    .filter((m): m is MarketSnapshot => m !== null);
}

function normalizeTotals(raw: unknown, ts: number): MarketsTotals | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const totals: MarketsTotals = {
    total_trades: num(r.total_trades),
    volume_24h: num(r.volume_24h),
    volume_7d: num(r.volume_7d),
    volume_30d: num(r.volume_30d),
    total_oi: num(r.total_oi),
    ts,
  };
  return Object.values(totals).every(
    (value) => Number.isFinite(value) && value >= 0,
  )
    ? totals
    : null;
}

// ── React hooks ───────────────────────────────────────────────────────

const EMPTY_ROWS: MarketSnapshot[] = [];
const noFrame = () => null;
const noSubscription = () => () => {};
const currentFrame = () => state.frame;

function subscribeMarkets(notify: () => void) {
  state.subsMarkets.add(notify);
  ensureConnected();
  return () => {
    state.subsMarkets.delete(notify);
    // A same-tick remount should not flap the socket.
    queueMicrotask(teardownIfIdle);
  };
}

/** Only a full frame on the current socket can supply trading inputs. */
export function useMarketsFrame(enabled = true) {
  const opens = useMarkOpens();
  const frame = useSyncExternalStore(
    enabled ? subscribeMarkets : noSubscription,
    enabled ? currentFrame : noFrame,
    noFrame,
  );
  return useMemo(() => {
    if (!frame) return null;
    const rows = frame.rows.map((row) =>
      withMarkOpen(row, opens.get(row.symbol) ?? null),
    );
    return { ...frame, rows };
  }, [frame, opens]);
}

/** Display rows include the last catalog during a bounded reconnect. */
export function useMarketsSnapshot(enabled = true): MarketSnapshot[] {
  return useMarketsFrame(enabled)?.rows ?? EMPTY_ROWS;
}

export function useMarketsRetained(): boolean {
  return useSyncExternalStore(
    subscribeMarkets,
    () => state.frame?.retained ?? false,
    () => false,
  );
}

/** Look up a display row without rerendering on other symbols' updates. */
export function useMarketSnapshot(
  symbol: string | undefined | null,
): MarketSnapshot | undefined {
  const key = symbol?.toUpperCase();
  const open = useMarkOpen(key);
  const row = useSyncExternalStore(
    key ? subscribeMarkets : noSubscription,
    () => (key ? state.marketsBySymbol.get(key) : undefined),
    () => undefined,
  );
  return useMemo(() => row && withMarkOpen(row, open), [row, open]);
}

/**
 * Subscribe to the aggregate totals feed (`markets@totals`). Returns
 * `null` until the first frame arrives.
 */
export function useMarketsTotals(): MarketsTotals | null {
  const [totals, setTotals] = useState<MarketsTotals | null>(state.totals);

  useEffect(() => {
    queueMicrotask(ensureConnected);
    if (totals !== state.totals) setTotals(state.totals);
    state.subsTotals.add(setTotals);
    return () => {
      state.subsTotals.delete(setTotals);
      queueMicrotask(teardownIfIdle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return totals;
}

/**
 * Observe the connection state for UI affordances (live dot, retry prompt).
 */
export function useMarketsStreamConnection(): ConnectionState {
  const [conn, setConn] = useState<ConnectionState>(state.connection);

  useEffect(() => {
    queueMicrotask(ensureConnected);
    setConn(state.connection);
    state.subsConnection.add(setConn);
    return () => {
      state.subsConnection.delete(setConn);
      queueMicrotask(teardownIfIdle);
    };
  }, []);

  return conn;
}
