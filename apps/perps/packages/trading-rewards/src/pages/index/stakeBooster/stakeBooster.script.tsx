import { CurrentEpochEstimate } from "@paxeer-network/hooks";
import { useTradingRewardsContext } from "../provider";
import { useDataTap } from "@paxeer-network/react-app";
import { Decimal } from "@paxeer-network/utils";
import { useMemo } from "react";

export const useStakeBoosterScript = () => {
  const { stakeUrl, curEpochEstimate } = useTradingRewardsContext();

  const stakeNow = stakeUrl?.trim()
    ? () => window.open(stakeUrl, "_blank", "noopener,noreferrer")
    : undefined;
  const estimateValue = useDataTap(curEpochEstimate);

  const booster = useMemo(() => {
    const estStakeBoost = curEpochEstimate?.est_stake_boost;
    if (typeof estStakeBoost === "undefined" || estStakeBoost === null) {
      return undefined;
    }

    if (estStakeBoost === 0) return estStakeBoost;

    return new Decimal(estStakeBoost)
      .div(new Decimal(10).pow(0.15))
      .toDecimalPlaces(2, Decimal.ROUND_DOWN)
      .toString();
  }, [curEpochEstimate?.est_stake_boost]);
  return {
    curEpochEstimate: estimateValue ?? undefined,
    stakeNow,
    booster,
  };
};

export type StakeBoosterReturns = ReturnType<typeof useStakeBoosterScript>;
