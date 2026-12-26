import { useSyncExternalStore } from "react";
import { startMarketPriceReader } from "./hooks/perps/useMarketPriceStatus";

export interface PriceVerdict {
  price_stale?: boolean | null;
  price_time?: number | null;
  price_max_age_ms?: number | null;
}

type Pause = { since: number | null };
export const PAUSE_CONFIRM_MS = 2000;
const servicePending = new Map<string, number>();
const interimPending = new Map<string, number>();
const serviceSymbols = new Set<string>();
const uncovered = new Set<string>();
let stopReader: (() => void) | undefined;
let confirmed: ReadonlyMap<string, Pause> = new Map();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) syncReader();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      interimPending.clear();
      syncReader();
    }
  };
}

const key = (symbol = "") =>
  symbol
    .toUpperCase()
    .replace(/^PERP_/, "")
    .replace(/_USDC$/, "");

export function marketPause(symbol: string) {
  return confirmed.get(key(symbol));
}

export function useMarketPause(symbol: string) {
  return useSyncExternalStore(
    subscribe,
    () => marketPause(symbol),
    () => undefined,
  );
}

export function usePausedMarkets() {
  return useSyncExternalStore(
    subscribe,
    () => confirmed,
    () => confirmed,
  );
}

export function hasStaleReadings() {
  if (servicePending.size) return true;
  for (const symbol of confirmed.keys()) {
    if (serviceSymbols.has(symbol)) return true;
  }
  return false;
}

export function interruptPriceReadings() {
  servicePending.clear();
}

function nextDelay(elapsed: number, valid: boolean) {
  // Confirmation is timed from receipt. Regular polls are timed from dispatch.
  if (valid && interimPending.size) return PAUSE_CONFIRM_MS;
  let interval = 30_000;
  for (const symbol of confirmed.keys()) {
    if (!serviceSymbols.has(symbol)) {
      interval = 10_000;
      break;
    }
  }
  return Math.max(0, interval - elapsed);
}

function syncReader() {
  if (
    listeners.size &&
    (!serviceSymbols.size || uncovered.size) &&
    typeof document !== "undefined"
  ) {
    stopReader ??= startMarketPriceReader(
      (rows) => observePrices(rows, true, "interim"),
      nextDelay,
    );
  } else {
    stopReader?.();
    stopReader = undefined;
  }
}

function pauseStart({ price_time: time, price_max_age_ms }: PriceVerdict) {
  const age = price_max_age_ms ?? 0;
  if (
    time == null ||
    !Number.isSafeInteger(time) ||
    !Number.isSafeInteger(age) ||
    time < 0 ||
    age < 0 ||
    !Number.isFinite(new Date(time + age).getTime())
  )
    return null;
  return time + age;
}

// Observe network answers once, before filtering out expired marks. A second
// reading across a block boundary avoids reacting to a brief price gap.
export function observePrices(
  rows: readonly (PriceVerdict & { symbol: string; paxeerSymbol?: string })[],
  full = true,
  source: "service" | "interim" = "service",
) {
  const pending = source === "service" ? servicePending : interimPending;
  const now = performance.now();
  let next: Map<string, Pause> | undefined;
  const missing = full ? new Set(pending.keys()) : undefined;
  for (const row of rows) {
    const name = row?.paxeerSymbol ?? row?.symbol;
    if (!name || typeof name !== "string") continue;
    const symbol = key(name);
    missing?.delete(symbol);
    // Once the service speaks for a market, an older in-flight summary
    // cannot confirm, reopen or replace that market's pause.
    if (source === "service" && typeof row.price_stale === "boolean") {
      serviceSymbols.add(symbol);
      uncovered.delete(symbol);
      interimPending.delete(symbol);
    } else if (!serviceSymbols.has(symbol)) {
      uncovered.add(symbol);
    } else if (source === "interim") {
      continue;
    }
    const pause = confirmed.get(symbol);
    if (row.price_stale !== true) {
      pending.delete(symbol);
      // Only a positive fresh verdict can reopen a confirmed pause.
      if (pause && row.price_stale === false)
        (next ??= new Map(confirmed)).delete(symbol);
      continue;
    }
    if (!pause) {
      const first = pending.get(symbol);
      if (first === undefined) {
        pending.set(symbol, now);
        continue;
      }
      if (now - first < PAUSE_CONFIRM_MS) continue;
      pending.delete(symbol);
    }
    const since = pauseStart(row);
    if (!pause || pause.since !== since)
      (next ??= new Map(confirmed)).set(symbol, { since });
  }
  missing?.forEach((symbol) => pending.delete(symbol));
  syncReader();
  if (next) {
    confirmed = next;
    listeners.forEach((listener) => listener());
  }
}

export function isLimitReduction(type?: string, reduceOnly?: boolean) {
  return reduceOnly === true && type?.toUpperCase() === "LIMIT";
}

export function canReduceAtLimit(
  type: string | undefined,
  reduceOnly: boolean | undefined,
  side: string,
  position = 0,
) {
  return (
    isLimitReduction(type, reduceOnly) &&
    (side === "SELL" ? position > 0 : side === "BUY" && position < 0)
  );
}
