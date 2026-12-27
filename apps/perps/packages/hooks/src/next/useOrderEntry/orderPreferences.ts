import { useSyncExternalStore } from "react";
import { OrderSide, OrderType } from "@paxeer-network/types";
import {
  DEFAULT_SLIPPAGE_PERCENT,
  parseStoredSlippage,
  SLIPPAGE_STORAGE_KEY,
} from "../../slippage";

// Only size unit and slippage read storage when this document starts.
// Side and type start at Buy and Limit. All four keep local edits across markets.
function orderPreference<T extends string>(
  key: string,
  fallback: T,
  parse?: (raw: string) => T,
) {
  let value = fallback;
  if (parse && typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) value = parse(raw);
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
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Edits still apply to this tab when persistence is unavailable.
    }
    listeners.forEach((notify) => notify());
  };
  function useValue() {
    return [useSyncExternalStore(subscribe, get, () => fallback), set] as const;
  }
  return { get, set, useValue };
}

export const orderSidePreference = orderPreference<OrderSide>(
  "paxeer-network-order-entry-order-side",
  OrderSide.BUY,
);

export const orderTypePreference = orderPreference<OrderType>(
  "paxeer-network-order-entry-order-type",
  OrderType.LIMIT,
);

const slippage = orderPreference(
  SLIPPAGE_STORAGE_KEY,
  String(DEFAULT_SLIPPAGE_PERCENT),
  (raw) => String(parseStoredSlippage(raw)),
);

export const useOrderSlippage = slippage.useValue;
export const getOrderSlippage = () => Number(slippage.get());

export enum OrderTotalType {
  OrderSize = "orderSize",
  InitialMargin = "initialMargin",
}

export const useOrderTotalType = orderPreference<OrderTotalType>(
  "paxeerNetwork_order_total_type",
  OrderTotalType.OrderSize,
  (raw) =>
    JSON.parse(raw) === OrderTotalType.InitialMargin
      ? OrderTotalType.InitialMargin
      : OrderTotalType.OrderSize,
).useValue;
