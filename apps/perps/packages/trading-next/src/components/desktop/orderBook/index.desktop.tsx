import {
  FC,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useLocalStorage } from "@paxeer-network/hooks";
import { EMPTY_LIST } from "@paxeer-network/types";
import { cn, Flex, Grid, Spinner } from "@paxeer-network/ui";
import { MarketPrice } from "@paxeer-network/ui/marketPause";
import type { OrderBookSpread } from "@paxeer-network/utils";
import { BasicSymbolInfo } from "../../../types/types";
import { BuySellRatioBar, BuySellRatio } from "../../base/orderBook";
import {
  ORDERBOOK_COIN_UNIT_KEY,
  OrderBookProvider,
} from "../../base/orderBook/orderContext";
import type { TotalMode } from "../../base/orderBook/types";
import { InjectableDesktopAsks } from "./asks.desktop";
import { InjectableDesktopBids } from "./bids.desktop";
import { BuySellRatioSettings } from "./buySellRatio";
import { DesktopDepthSelect } from "./depthSelect.desktop";
import { DesktopHeader } from "./header.desktop";
import { DesktopMarkPrice } from "./markPrice.desktop";

type CoinUnit = "base" | "quote";

export interface DesktopOrderBookProps {
  symbol: string;
  asks: any[];
  bids: any[];
  markPrice: number;
  lastPrice: number[];
  spread?: OrderBookSpread;
  onItemClick?: (item: number[]) => void;
  depths: string[];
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
  pendingOrders?: number[];
  symbolInfo: BasicSymbolInfo;
  showBuySellRatio?: boolean;
  setShowBuySellRatio?: (show: boolean) => void;
  buySellRatio?: BuySellRatio | null;
}

export const DesktopOrderBook: FC<DesktopOrderBookProps> = (props) => {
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

  const divRef = useRef<HTMLDivElement>(null);

  const [showTotal, setShowTotal] = useState(false);

  // The widget remounts on symbol changes. Migrate a legacy choice once so
  // an older page cannot change it between mounts.
  const legacyUnit = useMemo<CoinUnit | undefined>(() => {
    if (!quote || typeof window === "undefined") return;
    try {
      if (window.localStorage.getItem(ORDERBOOK_COIN_UNIT_KEY) !== null) return;
      const legacy = window.localStorage.getItem("orderbook_coin_type");
      if (legacy === null) return;
      return legacy === JSON.stringify(quote) ? "quote" : "base";
    } catch {
      return;
    }
  }, [quote]);
  const [unit, setUnit] = useLocalStorage<CoinUnit>(
    ORDERBOOK_COIN_UNIT_KEY,
    legacyUnit ?? "base",
  );
  useEffect(() => {
    if (
      legacyUnit &&
      window.localStorage.getItem(ORDERBOOK_COIN_UNIT_KEY) === null
    ) {
      setUnit(legacyUnit);
    }
  }, [legacyUnit, setUnit]);
  const onTotalModeChange = useCallback(
    (mode: TotalMode) => setUnit(mode === "amount" ? "quote" : "base"),
    [setUnit],
  );

  useLayoutEffect(() => {
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { inlineSize: width } = entry.borderBoxSize[0];
        flushSync(() => setShowTotal(width >= 360));
      }
    });

    const targetDiv = divRef.current;

    if (targetDiv) {
      setShowTotal(targetDiv.getBoundingClientRect().width >= 360);
      resizeObserver.observe(targetDiv);
    }

    return () => {
      if (targetDiv) {
        resizeObserver.unobserve(targetDiv);
      }
    };
  }, []);

  return (
    <OrderBookProvider
      cellHeight={props.cellHeight ?? 20}
      onItemClick={props.onItemClick}
      depth={props.activeDepth}
      showTotal={showTotal}
      totalMode={unit === "quote" ? "amount" : "quantity"}
      onTotalModeChange={onTotalModeChange}
      pendingOrders={props.pendingOrders || EMPTY_LIST}
      symbolInfo={props.symbolInfo}
      showBuySellRatio={showBuySellRatio}
      onShowBuySellRatioChange={setShowBuySellRatio}
    >
      <Grid
        cols={1}
        rows={showBuySellRatio ? 6 : 5}
        id="oui-orderbook-desktop"
        ref={divRef}
        className={cn(
          "oui-orderBook",
          "oui-relative oui-size-full",
          // Rows: precision chip row, column heads, asks, spread, bids and
          // the optional buy/sell ratio bar.
          showBuySellRatio
            ? "oui-grid-rows-[auto,auto,1fr,auto,1fr,auto]"
            : "oui-grid-rows-[auto,auto,1fr,auto,1fr]",
        )}
      >
        <Flex
          justify="between"
          itemAlign="center"
          gap={1}
          className="oui-h-control-sm oui-px-3"
        >
          <DesktopDepthSelect
            depths={props.depths}
            value={props.activeDepth}
            onChange={onDepthChange}
          />
          <BuySellRatioSettings
            showBuySellRatio={showBuySellRatio}
            setShowBuySellRatio={setShowBuySellRatio}
          />
        </Flex>
        <MarketPrice
          symbol={props.symbol}
          noticeClassName="oui-row-start-2 oui-row-end-[-1] oui-min-h-0 oui-content-center oui-overflow-y-auto oui-break-words oui-px-3 oui-text-center"
        >
          <DesktopHeader quote={quote} base={base} />
          {/* symbolInfo/depth: required by injectable props so plugins replacing Asks/Bids receive them */}
          <InjectableDesktopAsks
            data={[...props.asks]}
            symbolInfo={props.symbolInfo}
            depth={props.activeDepth}
          />
          <DesktopMarkPrice
            spread={props.spread}
            isLoading={isLoading}
            lastPrice={lastPrice}
            markPrice={markPrice}
            // ======================================================================
            // ==         🔥🔥🔥🔥🔥🔥🔥 DO NOT MODIFY THIS 🔥🔥🔥🔥🔥🔥🔥              ==
            // ======================================================================
            // Use shallow copy here to avoid mutating the original props array when sorting or modifying inside the component.
            // Note: This only clones the array itself, not the element objects.
            asks={[...props.asks]}
            bids={[...props.bids]}
            symbolInfo={props.symbolInfo}
          />
          <InjectableDesktopBids
            data={[...props.bids]}
            symbolInfo={props.symbolInfo}
            depth={props.activeDepth}
          />
          {showBuySellRatio && (
            <BuySellRatioBar
              ratio={buySellRatio || null}
              className="oui-h-toolbar oui-border-t oui-border-line oui-px-3 oui-text-2xs"
            />
          )}
          {isLoading && (
            <div className="oui-bg-base-9/70 oui-absolute oui-inset-0 oui-z-10 oui-flex oui-items-center oui-justify-center">
              <Spinner />
            </div>
          )}
        </MarketPrice>
      </Grid>
    </OrderBookProvider>
  );
};
