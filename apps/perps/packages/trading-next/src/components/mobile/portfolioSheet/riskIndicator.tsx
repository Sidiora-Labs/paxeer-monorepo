import { FC } from "react";
import { useAccount, useMarginRatio } from "@paxeer-network/hooks";
import { AccountStatusEnum } from "@paxeer-network/types";
import { cn } from "@paxeer-network/ui";
import { useRiskRateWarning } from "../../desktop/riskRate/riskRate.script";

interface RiskIndicatorProps {
  size?: number;
  className?: string;
}

export const RiskIndicator: FC<RiskIndicatorProps> = (props) => {
  const { size = 20, className } = props;

  const { state } = useAccount();
  const { marginRatio, mmr } = useMarginRatio();
  useRiskRateWarning(
    state.status >= AccountStatusEnum.EnableTrading ||
      state.status === AccountStatusEnum.EnableTradingWithoutConnected,
    marginRatio,
    mmr,
  );

  return (
    <div
      className="oui-flex oui-justify-center oui-items-end"
      style={{
        background: "url(/images/riskLevelBg.png)",
        backgroundSize: "contain",
        backgroundRepeat: "no-repeat",
        backgroundPosition: "center bottom",
        width: `${size}px`,
        height: `14px`,
      }}
    >
      <div
        className={cn(
          "oui-relative oui-size-0.5 oui-rounded-full oui-bg-base-contrast after:oui-absolute after:oui-end-0 after:oui-block after:oui-h-0.5 after:oui-w-2.5 after:oui-rounded-full after:oui-bg-base-contrast-54 after:oui-content-['']",
          className,
          // {
          //   "oui-rotate-0": value > 1,
          //   "oui-rotate-90": value >= 0.05 && value <= 1,
          //   "oui-rotate-180": value < 0.05,
          // }
        )}
      ></div>
    </div>
  );
};
