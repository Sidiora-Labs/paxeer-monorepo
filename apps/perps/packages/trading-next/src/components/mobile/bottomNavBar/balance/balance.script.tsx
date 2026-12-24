import { useCollateral, useLocalStorage } from "@paxeer-network/hooks";
import { useSyncExternalStore } from "react";
import {
  getNativeSnapshot,
  subscribeNativeSnapshot,
} from "@paxeer-network/paxeer-backend/runtime";
import { useCanTrade, useDataTap } from "@paxeer-network/react-app";

export const useBalanceScript = () => {
  const canTrade = useCanTrade();
  const { freeCollateral } = useCollateral({ dp: 2 });
  const available = useDataTap(freeCollateral);
  const native = useSyncExternalStore(
    subscribeNativeSnapshot,
    getNativeSnapshot,
    getNativeSnapshot,
  );
  // Same key the trade page's total-value block uses to mask figures.
  const [hideAssets] = useLocalStorage("hideAssets", false);

  return {
    canTrade,
    available: canTrade
      ? (available ?? 0) + Number(native.walletBalances.USDC ?? 0)
      : null,
    accountAvailable: native.freeCollateral ?? 0,
    walletAvailable: Number(native.walletBalances.USDC ?? 0),
    hideAssets: Boolean(hideAssets),
  };
};

export type BalanceState = ReturnType<typeof useBalanceScript>;
