import { FC } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { cn, Text, Tooltip } from "@paxeer-network/ui";
import {
  resolveOrderBookSpread,
  type OrderBookSpread,
} from "@paxeer-network/utils";
import { BasicSymbolInfo } from "../../../types/types";
import { MarkPriceView } from "../../base/orderBook/markPrice";
import { MiddlePriceView } from "../../base/orderBook/midPriceView";
import { useOrderBookContext } from "../../base/orderBook/orderContext";

interface DesktopMarkPriceProps {
  markPrice: number;
  lastPrice: number[];
  spread?: OrderBookSpread;
  isLoading?: boolean;
  asks: number[][];
  bids: number[][];
  symbolInfo: BasicSymbolInfo;
}

export const DesktopMarkPrice: FC<DesktopMarkPriceProps> = (props) => {
  const { markPrice = 0, lastPrice, symbolInfo } = props;
  const spread = resolveOrderBookSpread(props);
  const { showTotal } = useOrderBookContext();

  return (
    <div className="oui-relative oui-flex oui-h-control-sm oui-cursor-pointer oui-flex-row oui-items-center oui-justify-between oui-border-y oui-border-line oui-ps-3 oui-text-xs oui-tabular-nums oui-text-base-contrast">
      <div
        className={cn(
          "oui-basis-7/12 oui-flex oui-flex-row oui-items-center oui-me-2 oui-justify-between",
          showTotal && "oui-basis-5/12",
        )}
      >
        <MiddlePriceView
          markPrice={markPrice}
          lastPrice={lastPrice}
          unavailable={typeof spread !== "number" ? "–" : undefined}
          quote_dp={symbolInfo.quote_dp}
          className="oui-text-sm oui-font-semibold"
          iconSize={16}
        />
        <MarkPriceView
          markPrice={markPrice}
          quote_dp={symbolInfo.quote_dp}
          iconSize={12}
        />
      </div>
      <div
        className={cn(
          "oui-basis-5/12 oui-flex oui-items-center oui-fex-row oui-overflow-hidden oui-relative oui-justify-end",
          showTotal && "oui-basis-7/12",
          typeof spread === "string" && "oui-min-w-max",
          "oui-pe-3",
        )}
      >
        <Spread spread={spread} />
      </div>
    </div>
  );
};

const Spread: FC<{ spread: OrderBookSpread }> = ({ spread }) => {
  const { t } = useTranslation();
  const label =
    typeof spread === "number"
      ? `${spread}%`
      : spread === null
        ? "–"
        : t(`trading.orderBook.${spread}`);

  return (
    <div>
      <Tooltip
        content={t("trading.orderBook.spreadRatio.tooltip")}
        className="oui-max-w-60"
      >
        <Text
          size="2xs"
          intensity={36}
          className={
            "oui-whitespace-nowrap oui-cursor-pointer oui-underline oui-decoration-dashed oui-decoration-1 oui-underline-offset-4 oui-decoration-base-contrast-36"
          }
        >
          {label}
        </Text>
      </Tooltip>
    </div>
  );
};
