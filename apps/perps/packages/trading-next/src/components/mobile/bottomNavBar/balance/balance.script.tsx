import { useCollateral, useLocalStorage } from "@paxeer-network/hooks";
import { useCanTrade, useDataTap } from "@paxeer-network/react-app";

export const useBalanceScript = () => {
  const canTrade = useCanTrade();
  const { freeCollateral } = useCollateral({ dp: 2 });
  const available = useDataTap(freeCollateral);
  // Same key the trade page's total-value block uses to mask figures.
  const [hideAssets] = useLocalStorage("hideAssets", false);

  return {
    canTrade,
    available: canTrade ? (available ?? 0) : null,
    hideAssets: Boolean(hideAssets),
  };
};

export type BalanceState = ReturnType<typeof useBalanceScript>;
