import { FC, useEffect, useState } from "react";
import { useLocalStorage } from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import { EMPTY_LIST } from "@paxeer-network/types";
import {
  Checkbox,
  cn,
  Flex,
  Sheet,
  SheetContent,
  SheetTrigger,
  Spinner,
  Text,
  VectorIcon,
} from "@paxeer-network/ui";
import { MarketPrice } from "@paxeer-network/ui/marketPause";
import {
  getOrderBookSpread,
  type OrderBookSpread,
} from "@paxeer-network/utils";
import { BasicSymbolInfo } from "../../../types/types";
import { BuySellRatioBar, BuySellRatio } from "../../base/orderBook";
import {
  ORDERBOOK_MOBILE_COIN_TYPE_KEY,
  OrderBookProvider,
} from "../../base/orderBook/orderContext";
import { BuySellRatioSettings } from "../../desktop/orderBook/buySellRatio";
import { FundingRateWidget } from "../fundingRate";
import { Asks } from "./asks";
import { Bids } from "./bids";
import { DepthSelect } from "./depthSelect";
import { Header } from "./header";
import { MarkPrice } from "./markPrice";

export interface OrderBookProps {
  asks: any[];
  bids: any[];
  markPrice: number;
  lastPrice: number[];
  spread?: OrderBookSpread;
  onItemClick?: (item: number[]) => void;
  depths?: string[];
  activeDepth?: string;
  onDepthChange?: (depth: number) => void;
  //
  autoSize?: boolean;
  level?: number;
  base: string;
  quote: string;

  isLoading?: boolean;

  cellHeight?: number;

  className?: string;
  /** Same key as order book stream / funding APIs (e.g. may include broker suffix). */
  symbol: string;
  symbolInfo: BasicSymbolInfo;
  showBuySellRatio?: boolean;
  setShowBuySellRatio?: (show: boolean) => void;
  buySellRatio?: BuySellRatio | null;
}

export const OrderBook: FC<OrderBookProps> = (props) => {
  const {
    lastPrice,
    markPrice,
    quote,
    base,
    isLoading,
    onDepthChange,
    showBuySellRatio = true,
    setShowBuySellRatio,
    buySellRatio,
  } = props;

  const { t } = useTranslation();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [coinUnit, setCoinUnit] = useLocalStorage<"qty" | "base" | "quote">(
    ORDERBOOK_MOBILE_COIN_TYPE_KEY,
    "qty",
  );

  return (
    <OrderBookProvider
      cellHeight={props.cellHeight ?? 20}
      onItemClick={props.onItemClick}
      depth={props.activeDepth}
      pendingOrders={EMPTY_LIST}
      showTotal={false}
      symbolInfo={props.symbolInfo}
      showBuySellRatio={showBuySellRatio}
      onShowBuySellRatioChange={setShowBuySellRatio}
    >
      <Flex
        direction={"column"}
        px={4}
        py={2}
        id="oui-orderbook-mobile"
        className={cn(
          "oui-orderBook oui-relative oui-size-full",
          props.className,
        )}
        justify={"start"}
        itemAlign={"start"}
      >
        <Flex justify="between" itemAlign="center" className="oui-w-full">
          <FundingRateWidget symbol={props.symbol} />
          <BuySellRatioSettings
            showBuySellRatio={showBuySellRatio}
            setShowBuySellRatio={setShowBuySellRatio}
          />
        </Flex>
        <MarketPrice
          symbol={props.symbol}
          noticeClassName={cn(
            "oui-w-full oui-content-center oui-break-words oui-text-center",
            // The phone tab sizes to ten rows plus prices, headings and depth
            // (6rem), with another 2rem for the optional ratio and its margin.
            showBuySellRatio
              ? "oui-min-h-[calc(10*var(--oui-row-book)+8rem)]"
              : "oui-min-h-[calc(10*var(--oui-row-book)+6rem)]",
          )}
        >
          <MarkPrice
            lastPrice={lastPrice}
            markPrice={markPrice}
            spread={
              props.spread === undefined
                ? getOrderBookSpread(props.asks, props.bids)
                : props.spread
            }
          />
          <Header quote={quote} base={base} />
          {/* Bids on the left and asks on the right, best prices at the top,
              meeting at the centre. Asks arrive highest first, so their list is
              shown in reverse. */}
          <div className="oui-grid oui-w-full oui-grid-cols-2">
            <Bids data={props.bids} />
            <div className="[&_.oui-orderBook-list]:oui-flex-col-reverse">
              <Asks data={props.asks} />
            </div>
          </div>
          <DepthSelect
            depth={props.depths || EMPTY_LIST}
            value={props.activeDepth}
            onChange={onDepthChange}
          />
          {showBuySellRatio && (
            <BuySellRatioBar
              ratio={buySellRatio || null}
              className="oui-px-0 oui-text-3xs oui-h-6 oui-mt-2"
            />
          )}
          {isLoading && (
            <div className="oui-absolute oui-inset-0 oui-z-10 oui-flex oui-h-full oui-min-h-96 oui-items-center oui-justify-center oui-bg-base-10/70">
              <Spinner />
            </div>
          )}
        </MarketPrice>
      </Flex>
    </OrderBookProvider>
  );
};
