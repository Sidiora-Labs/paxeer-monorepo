import { useSyncExternalStore } from "react";
import {
  getNativeSnapshot,
  subscribeNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import { formatUnits } from "viem";

function currentTier() {
  const snapshot = getNativeSnapshot();
  return snapshot.connected ? snapshot.feeTier : undefined;
}

export function useAccountFeeTier() {
  const view = useSyncExternalStore(
    subscribeNativeSnapshot,
    currentTier,
    currentTier,
  );
  if (!view) return;
  return {
    tier: view.tier,
    volume: formatUnits(view.volume14dUsd, 18),
    maker: view.makerBps,
    taker: view.takerBps,
  };
}
