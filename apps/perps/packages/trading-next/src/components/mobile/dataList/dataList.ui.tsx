/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useMemo } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { AssetsModule } from "@paxeer-network/portfolio";
import { OrderStatus } from "@paxeer-network/types";
import {
  Button,
  Checkbox,
  cn,
  Divider,
  Flex,
  TabPanel,
  Tabs,
  Text,
} from "@paxeer-network/ui";
import type { TabPanelProps } from "@paxeer-network/ui";
import { MobileOrderListWidget, TabType } from "@paxeer-network/ui-orders";
import {
  MobileLiquidationWidget,
  MobilePositionHistoryWidget,
  MobilePositionsWidget,
} from "@paxeer-network/ui-positions";
import { formatSymbol } from "@paxeer-network/utils";
import {
  type DataListState,
  DataListTabSubType,
  DataListTabType,
} from "./dataList.script";

import { OrderBookWidget } from "../../base/orderBook";
import { PositionHeaderWidget } from "../../base/positionHeader";
import { MWebLastTrades } from "../lastTrades/lastTrades.widget";

const SymbolControlHeader: React.FC<
  DataListState & { type: TabType; ordersStatus?: OrderStatus }
> = (props) => {
  const { pendingOrderCount, tpSlOrderCount, type, symbol } = props;
  const { t } = useTranslation();
  const cancelAllDisabled = useMemo(() => {
    if (type === TabType.pending) {
      return pendingOrderCount === 0;
    }
    if (type === TabType.tp_sl) {
      return tpSlOrderCount === 0;
    }
    return false;
  }, [pendingOrderCount, tpSlOrderCount, type]);
  const formattedSymbol = props.showAllSymbol
    ? undefined
    : symbol
      ? formatSymbol(symbol, "base")
      : symbol;
  return (
    <Flex
      px={4}
      py={2}
      width={"100%"}
      justify={"between"}
      gap={2}
      className="oui-bg-base-10"
    >
      <Flex className="oui-cursor-pointer oui-gap-2">
        <Checkbox
          color="white"
          checked={!props.showAllSymbol}
          onCheckedChange={(checked: boolean) => {
            props.setShowAllSymbol(!checked);
          }}
        />
        <Text
          size="sm"
          intensity={54}
          onClick={() => {
            props.setShowAllSymbol(!props.showAllSymbol);
          }}
        >
          {t("trading.hideOtherSymbols")}
        </Text>
      </Flex>
      <Button
        variant="outlined"
        size="sm"
        color="danger"
        onClick={() => props.onCloseAll(props.type)}
        disabled={cancelAllDisabled}
      >
        {!props.showAllSymbol
          ? t("orders.cancelAll.ofSymbol", { symbol: formattedSymbol })
          : t("orders.cancelAll")}
      </Button>
    </Flex>
  );
};

const OrdersView: React.FC<
  DataListState & { type: TabType; ordersStatus?: OrderStatus }
> = (props) => {
  return (
    <Flex direction={"column"} pb={2} width={"100%"}>
      <Divider className="oui-w-full" />
      {props.type !== TabType.orderHistory && (
        <SymbolControlHeader {...props} />
      )}
      <MobileOrderListWidget
        symbol={props.showAllSymbol ? undefined : props.symbol}
        onSymbolChange={props.onSymbolChange}
        type={props.type}
        ordersStatus={props.ordersStatus}
        classNames={{
          root: "oui-w-full oui-hide-scrollbar oui-overflow-y-auto",
          content: "!oui-space-y-0",
          cell: "oui-min-h-row-dense oui-px-4 oui-py-3 oui-bg-base-10",
        }}
        sharePnLConfig={props.sharePnLConfig}
        showFilter={props.type === TabType.orderHistory}
        filterConfig={{ range: { from: undefined, to: undefined } }}
      />
    </Flex>
  );
};

const PositionsView: React.FC<DataListState> = (props) => {
  return (
    <Flex direction={"column"} gap={2}>
      <React.Suspense fallback={null}>
        <PositionHeaderWidget
          pnlNotionalDecimalPrecision={props.pnlNotionalDecimalPrecision}
          setPnlNotionalDecimalPrecision={props.setPnlNotionalDecimalPrecision}
          symbol={props.showAllSymbol ? undefined : props.symbol}
          unPnlPriceBasis={props.unPnlPriceBasis}
          setUnPnlPriceBasic={props.setUnPnlPriceBasic}
        />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <MobilePositionsWidget
          symbol={props.showAllSymbol ? undefined : props.symbol}
          onSymbolChange={props.onSymbolChange}
          sharePnLConfig={props.sharePnLConfig}
          pnlNotionalDecimalPrecision={props.pnlNotionalDecimalPrecision}
        />
      </React.Suspense>
    </Flex>
  );
};

const HistoryTab: React.FC<DataListState> = (props) => {
  const { t } = useTranslation();
  return (
    <div className="oui-min-h-72">
      <Tabs
        value={props.subTab}
        onValueChange={(e: any) => props.setSubTab(e)}
        size="md"
        classNames={{ tabsList: "oui-px-4 oui-py-2" }}
      >
        <TabPanel
          title={t("positions.positionHistory")}
          value={DataListTabSubType.positionHistory}
        >
          <MobilePositionHistoryWidget
            symbol={props.showAllSymbol ? undefined : props.symbol}
            onSymbolChange={props.onSymbolChange}
            classNames={{
              cell: "oui-min-h-row-dense oui-px-4 oui-py-3 oui-bg-base-10",
            }}
            sharePnLConfig={props.sharePnLConfig}
          />
        </TabPanel>
        <TabPanel
          title={t("orders.orderHistory")}
          value={DataListTabSubType.orderHistory}
        >
          <OrdersView type={TabType.orderHistory} {...props} />
        </TabPanel>
      </Tabs>
    </div>
  );
};

export const DataList: React.FC<DataListState & { className?: string }> = (
  props,
) => {
  const { t } = useTranslation();
  const {
    positionCount = 0,
    pendingOrderCount = 0,
    tpSlOrderCount = 0,
    showAllSymbol,
    symbol,
    tab,
    setTab,
    className,
  } = props;

  const tabPanelItems: (TabPanelProps & { content?: React.ReactNode })[] = [
    {
      title: t("trading.orderBook"),
      value: DataListTabType.orderBook,
      content: (
        <React.Suspense fallback={null}>
          <OrderBookWidget symbol={symbol} />
        </React.Suspense>
      ),
    },
    {
      title: t("trading.tabs.trades"),
      value: DataListTabType.trades,
      content: (
        <React.Suspense fallback={null}>
          <MWebLastTrades symbol={symbol} />
        </React.Suspense>
      ),
    },
    {
      title: `${t("common.positions")} ${positionCount > 0 ? `(${positionCount})` : ""}`,
      value: DataListTabType.position,
      content: <PositionsView {...props} />,
    },
    {
      title: `${t("orders.status.pending")} ${pendingOrderCount > 0 ? `(${pendingOrderCount})` : ""}`,
      value: DataListTabType.pending,
      content: (
        <OrdersView
          type={TabType.pending}
          ordersStatus={OrderStatus.INCOMPLETE}
          {...props}
        />
      ),
    },
    {
      title: `${t("common.tpsl")} ${tpSlOrderCount > 0 ? `(${tpSlOrderCount})` : ""}`,
      value: DataListTabType.tp_sl,
      content: (
        <OrdersView
          type={TabType.tp_sl}
          ordersStatus={OrderStatus.INCOMPLETE}
          {...props}
        />
      ),
    },
    {
      title: t("trading.history"),
      value: DataListTabType.history,
      content: <HistoryTab {...props} />,
    },
    {
      title: t("positions.liquidation"),
      value: DataListTabType.liquidation,
      content: (
        <MobileLiquidationWidget
          enableLoadMore
          symbol={showAllSymbol ? undefined : symbol}
          classNames={{
            cell: "oui-min-h-row-dense oui-px-4 oui-py-3 oui-bg-base-10",
          }}
        />
      ),
    },
    {
      title: t("common.assets"),
      value: DataListTabType.assets,
      content: <AssetsModule.AssetsWidget />,
    },
  ];

  // A press inside a panel must not move focus to the panel itself (it is
  // focusable): the browser would scroll the focused panel into view between
  // press and release, and the release would land on another element. Presses
  // on the panel's own controls and fields still focus them.
  const keepPressInPlace = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    const focusable = target?.closest?.(
      'input,textarea,select,button,a[href],[contenteditable="true"],[tabindex]',
    );
    if (focusable?.getAttribute("role") === "tabpanel") {
      event.preventDefault();
    }
  };

  return (
    <Tabs
      value={tab}
      defaultValue={DataListTabType.orderBook}
      onValueChange={(e) => setTab(e as DataListTabType)}
      onMouseDown={keepPressInPlace}
      variant="contained"
      size="sm"
      className={cn("oui-trading-dataList-tabs", className)}
      classNames={{
        tabsList:
          "oui-px-4 oui-py-3 oui-overflow-x-auto oui-hide-scrollbar oui-flex-nowrap",
        trigger: "oui-shrink-0",
      }}
    >
      {tabPanelItems.map((item) => {
        const { content, ...rest } = item;
        return (
          <TabPanel {...rest} key={`item-${rest.value}`}>
            {content}
          </TabPanel>
        );
      })}
    </Tabs>
  );
};
