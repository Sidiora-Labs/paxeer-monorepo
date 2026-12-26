"use client";

import { useEffect, useState } from "react";
import type { MarketSnapshot } from "./useMarketsStream";

export const PRICE_FRESHNESS_MS = 30_000;

type PriceRow = Pick<MarketSnapshot, "mark_price" | "price_updated_at">;

export function isPriceFresh(
  row: PriceRow,
  now: number,
): row is {
  mark_price: number;
  price_updated_at: number;
} {
  return (
    row.mark_price !== null &&
    row.mark_price > 0 &&
    row.price_updated_at !== null &&
    Number.isFinite(row.price_updated_at) &&
    now - row.price_updated_at < PRICE_FRESHNESS_MS
  );
}

/** Pass null for a live catalog. Its socket watchdog owns liveness. */
export function usePriceFreshness(rows: readonly PriceRow[] | null): number {
  const [, tick] = useState(0);
  const now = Date.now();
  const expiring = rows !== null;
  useEffect(() => {
    if (!expiring || typeof document === "undefined") return;
    const resume = () => {
      if (!document.hidden) tick((value) => value + 1);
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [expiring]);
  useEffect(() => {
    if (!rows) return;
    let deadline = Infinity;
    for (const row of rows) {
      if (isPriceFresh(row, now))
        deadline = Math.min(
          deadline,
          row.price_updated_at + PRICE_FRESHNESS_MS,
        );
    }
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(
      () => tick((value) => value + 1),
      Math.min(PRICE_FRESHNESS_MS, Math.max(1, deadline - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [rows, now]);
  return now;
}
