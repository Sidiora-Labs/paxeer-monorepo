import { useSyncExternalStore } from "react";
import { priceWindowChange } from "./priceWindow";

const WINDOW_TTL = 5 * 60_000;

type Reading = { price: number; expires: number };
const windows = new Map<string, Reading | null>();
const listeners = new Set<() => void>();
const empty = new Map<string, number>();
let opens = empty;
let timer: ReturnType<typeof setTimeout> | undefined;

export function validMark(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

// A partial update leaves the original deadline alone. An explicit null
// withdraws the reading immediately, regardless of which feed supplied it.
export function receiveMarkWindows(
  rows: unknown[],
  source: "market" | "ticker",
) {
  const expires = Date.now() + WINDOW_TTL;
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const symbol = source === "ticker" ? row.paxeerSymbol : row.symbol;
    if (typeof symbol !== "string" || !symbol) continue;
    if (row.mark_price_24h === undefined) continue;
    const price = validMark(row.mark_price_24h);
    windows.set(symbol, price === null ? null : { price, expires });
  }
  refresh();
}

function refresh() {
  const now = Date.now();
  let deadline = Infinity;
  let next = opens;
  for (const [symbol, entry] of windows) {
    const reading = entry && entry.expires > now ? entry : null;
    if (!reading) windows.delete(symbol);
    else deadline = Math.min(deadline, reading.expires);
    if (opens.get(symbol) === reading?.price) continue;
    if (next === opens) next = new Map(opens);
    if (reading) next.set(symbol, reading.price);
    else next.delete(symbol);
  }
  clearTimeout(timer);
  if (Number.isFinite(deadline) && typeof window !== "undefined")
    timer = setTimeout(refresh, deadline - now);
  if (next === opens) return;
  opens = next;
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useMarkOpens() {
  return useSyncExternalStore(
    subscribe,
    () => opens,
    () => empty,
  );
}

export function useMarkOpen(symbol: string | undefined) {
  return useSyncExternalStore(
    subscribe,
    () => (symbol && opens.get(symbol)) || null,
    () => null,
  );
}

export function withMarkOpen<
  T extends {
    symbol: string;
    mark_price: number | null;
    mark_price_24h?: number | null;
  },
>(row: T, open = opens.get(row.symbol) ?? null) {
  if (row.mark_price_24h === open) return row;
  return {
    ...row,
    mark_price_24h: open,
    change_24h: priceWindowChange(row.mark_price, open),
  };
}
