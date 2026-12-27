import { useSyncExternalStore } from "react";
import { OrderSide, OrderType } from "@paxeer-network/types";
import {
  DEFAULT_SLIPPAGE_PERCENT,
  parseStoredSlippage,
  SLIPPAGE_STORAGE_KEY,
} from "../../slippage";

// All four preferences keep edits across markets in this tab.
function orderPreference<T extends string>(
  fallback: T,
  storage?: { key: string; parse: (raw: string) => T },
) {
  let value = fallback;
  if (storage && typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(storage.key);
      if (raw !== null) value = storage.parse(raw);
    } catch {
      // The browser may deny storage or contain malformed JSON.
    }
  }

  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const get = () => value;
  const set = (next: T) => {
    if (typeof window === "undefined") return;
    value = next;
    if (storage) {
      try {
        window.localStorage.setItem(storage.key, JSON.stringify(next));
      } catch {
        // Edits still apply to this tab when persistence is unavailable.
      }
    }
    listeners.forEach((notify) => notify());
  };
  function useValue() {
    return [useSyncExternalStore(subscribe, get, () => fallback), set] as const;
  }
  return { get, set, useValue };
}

// Discard legacy choices once when the document starts.
if (typeof window !== "undefined") {
  for (const key of [
    "paxeer-network-order-entry-order-side",
    "paxeer-network-order-entry-order-type",
  ]) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Storage can be unavailable even when the form is usable.
    }
  }
}

export const orderSidePreference = orderPreference<OrderSide>(OrderSide.BUY);
export const orderTypePreference = orderPreference<OrderType>(OrderType.LIMIT);

const slippage = orderPreference(String(DEFAULT_SLIPPAGE_PERCENT), {
  key: SLIPPAGE_STORAGE_KEY,
  parse: (raw) => String(parseStoredSlippage(raw)),
});

export const useOrderSlippage = slippage.useValue;
export const getOrderSlippage = () => Number(slippage.get());

export enum OrderTotalType {
  OrderSize = "orderSize",
  InitialMargin = "initialMargin",
}

export const useOrderTotalType = orderPreference<OrderTotalType>(
  OrderTotalType.OrderSize,
  {
    key: "paxeerNetwork_order_total_type",
    parse: (raw) =>
      JSON.parse(raw) === OrderTotalType.InitialMargin
        ? OrderTotalType.InitialMargin
        : OrderTotalType.OrderSize,
  },
).useValue;
