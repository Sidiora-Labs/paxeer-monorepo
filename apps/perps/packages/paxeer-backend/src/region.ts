import { useSyncExternalStore } from "react";

export type Place = "open" | "restricted" | "unknown";

function reason(place: Place) {
  return place === "unknown"
    ? "Location unavailable"
    : "Not available in your region";
}

export type Action =
  | "close"
  | "reduce"
  | "cancel"
  | "sell"
  | "protect"
  | "withdraw"
  | "open"
  | "deposit"
  | "start"
  | "swap";
const allowed: readonly Action[] = [
  "close",
  "reduce",
  "cancel",
  "sell",
  "protect",
  "withdraw",
];

let place: Place = "open";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyRegion(value: Place) {
  if (place === value) return;
  place = value;
  listeners.forEach((listener) => listener());
}

export function regionBlocks(action: Action) {
  return place !== "open" && !allowed.includes(action);
}

export function useRegionBlock(action: Action) {
  const regionReason = useSyncExternalStore(
    subscribe,
    () => (regionBlocks(action) ? reason(place) : ""),
    () => "",
  );
  return { regionBlocked: !!regionReason, regionReason };
}

export function assertAvailable(action: Action) {
  if (regionBlocks(action)) throw new Error(reason(place));
}

interface Call {
  address?: string;
  value?: bigint;
  functionName: string;
  args?: readonly unknown[];
}

export function contractAction(call: Call, sale?: Call): Action {
  const args = call.args ?? [];
  switch (call.functionName) {
    case "closePosition":
      return "close";
    case "partialClose":
      return "reduce";
    case "closePositionWithParams":
      return args[1] === 0n ? "close" : "reduce";
    case "swapExactInNative":
      return call.value && call.value > 0n && typeof args[0] === "string"
        ? "sell"
        : "swap";
    case "marketSell":
    case "placeLimitSell":
    case "placeStopLimitSell":
    case "placeStopLoss":
      return typeof args[0] === "string" &&
        typeof args[1] === "string" &&
        args[0] !== args[1] &&
        typeof args[2] === "bigint" &&
        args[2] > 0n
        ? "sell"
        : "swap";
    case "placeStopLossOrder":
    case "placeTakeProfitOrder":
    case "transferMargin":
    case "transferCollateral":
    case "setMarginMode":
    case "executeOrder":
    case "setPositionTpSl":
      return "protect";
    case "cancelOrder":
    case "cancelByCloid":
    case "cancelLimitOrder":
    case "cancelStopLimitOrder":
    case "cancelStopLossOrder":
      return "cancel";
    case "removeCollateral":
    case "emergencyWithdraw":
    case "withdraw":
      return "withdraw";
    case "placeOrder":
      return (args[0] as { reduceOnly?: boolean } | undefined)?.reduceOnly ===
        true
        ? "reduce"
        : "open";
    case "approve":
      // Spot sales pull (token, stablecoin, amount, ...) through their own rail.
      return sale &&
        sale.functionName !== "swapExactInNative" &&
        contractAction(sale) === "sell" &&
        !!call.address &&
        call.address === sale.args?.[0] &&
        !!sale.address &&
        args[0] === sale.address &&
        typeof args[1] === "bigint" &&
        args[1] > 0n &&
        args[1] === sale.args[2]
        ? "sell"
        : "deposit";
    case "addCollateral":
    case "topUpPosition":
    case "deposit":
      return "deposit";
    case "addSize":
    case "openPosition":
    case "placeLimitOrder":
    case "placeStopLimitOrder":
    default:
      return "open";
  }
}
