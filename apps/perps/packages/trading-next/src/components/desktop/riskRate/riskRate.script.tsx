import { useEffect, useMemo } from "react";
import {
  useAccount,
  useLeverage,
  useMarginRatio,
} from "@paxeer-network/hooks";
import { useDataTap } from "@paxeer-network/react-app";
import { AccountStatusEnum } from "@paxeer-network/types";
import { cue } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";

export const getRiskRateColor = (riskRate: null | number) => {
  if (riskRate === null) {
    return { isHigh: false, isMedium: false, isLow: false, isDefault: true };
  }

  const isLow = riskRate < 40;
  const isMedium = riskRate >= 40 && riskRate < 80;
  const isHigh = riskRate >= 80;
  const isDefault = !isLow && !isMedium && !isHigh;

  return { isHigh, isMedium, isLow, isDefault };
};

// The high band starts at 80 (isHigh). Once the warning has sounded it
// sounds again only after the rate has fallen below RISK_REARM.
const RISK_HIGH = 80;
const RISK_REARM = 70;
// The account's figures arrive in steps after a load; readings this soon
// after the first one only set the state.
const RISK_SETTLE_MS = 10_000;
// Shared by every place that shows the rate, so the page makes one sound per
// crossing. null: no reading since the rate was last shown, so the next
// reading only sets the state (a page load or an opened panel is silent).
let riskHigh: boolean | null = null;
let riskSince = 0;
let riskWatchers = 0;

/** Sounds the warning when the account's risk rate enters the high band. */
export const useRiskRateWarning = (
  isConnected: boolean,
  marginRatio: number | null,
  mmr: number | null,
) => {
  // the rate as a number, rounded as it is shown; none before the account's
  // figures are all in (the 0% shown meanwhile is not a reading)
  const rate = useDataTap(
    useMemo(() => {
      if (!isConnected || !marginRatio || !mmr) return null;
      return new Decimal(mmr)
        .div(marginRatio)
        .mul(100)
        .todp(2, Decimal.ROUND_UP)
        .toNumber();
    }, [isConnected, marginRatio, mmr]),
  );

  useEffect(() => {
    riskWatchers += 1;
    return () => {
      riskWatchers -= 1;
      if (riskWatchers === 0) riskHigh = null;
    };
  }, []);

  useEffect(() => {
    if (rate === null || !Number.isFinite(rate) || rate <= 0) {
      riskHigh = null;
    } else if (riskHigh === null) {
      riskHigh = rate >= RISK_HIGH;
      riskSince = Date.now();
    } else if (!riskHigh && rate >= RISK_HIGH) {
      riskHigh = true;
      if (
        Date.now() - riskSince >= RISK_SETTLE_MS &&
        document.visibilityState === "visible"
      )
        cue("warning");
    } else if (riskHigh && rate < RISK_REARM) {
      riskHigh = false;
    }
  }, [rate]);
};

/** The risk rate as shown: "--" without one, else the percentage to two places. */
export const riskRateText = (
  isConnected: boolean,
  marginRatio: number | null,
  mmr: number | null,
) => {
  if (!isConnected || marginRatio === null || mmr === null) {
    return "--";
  }

  if (marginRatio === 0 || mmr === 0) {
    return "0%";
  }

  const rate = new Decimal(mmr)
    .div(marginRatio)
    .mul(100)
    .todp(2, Decimal.ROUND_UP)
    .toString();

  // Drop zeros after the decimal point, and the point if nothing is left
  return `${rate.includes(".") ? rate.replace(/\.?0+$/, "") : rate}%`;
};

export const useRiskRateScript = () => {
  const { state } = useAccount();

  const isConnected =
    state.status >= AccountStatusEnum.EnableTrading ||
    state.status === AccountStatusEnum.EnableTradingWithoutConnected;
  const { marginRatio, currentLeverage, mmr } = useMarginRatio();

  const { curLeverage } = useLeverage();

  const riskRate = useMemo(
    () => riskRateText(isConnected, marginRatio, mmr),
    [isConnected, marginRatio, mmr],
  );

  const riskRateNumber = riskRate === "--" ? null : parseFloat(riskRate);

  const riskRateColor = useMemo(() => {
    return getRiskRateColor(riskRateNumber);
  }, [riskRateNumber]);

  const _curLeverage = useDataTap(currentLeverage);
  const _maxLeverage = useDataTap(curLeverage);
  const _riskRate = useDataTap(riskRate);
  useRiskRateWarning(isConnected, marginRatio, mmr);

  return {
    riskRate: _riskRate,
    riskRateColor,
    isConnected,
    currentLeverage: _curLeverage,
    maxLeverage: _maxLeverage,
  };
};

export type RiskRateState = ReturnType<typeof useRiskRateScript>;
