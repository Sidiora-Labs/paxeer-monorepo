import React from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Box, cn, Flex, Grid, TabPanel, Tabs, Text } from "@paxeer-network/ui";
import type { OrderBookAndTradesState } from "./orderBookAndTrades.script";

import { LastTradesWidget } from "../../base/lastTrades";

import { OrderBookWidget } from "../../base/orderBook";

const TwoColLayout: React.FC<OrderBookAndTradesState> = (props) => {
  const { t } = useTranslation();
  return (
    <Grid
      cols={2}
      width={"100%"}
      gap={3}
      className="oui-auto-rows-fr"
      style={{
        height: props.containerSize?.height,
      }}
    >
      <Flex
        direction={"column"}
        itemAlign={"start"}
        r="2xl"
        className="oui-relative oui-bg-base-9"
      >
        <Title title={t("trading.orderBook")} className="oui-px-3" />
        <React.Suspense fallback={null}>
          <OrderBookWidget
            symbol={props.symbol}
            height={
              props.containerSize
                ? props.containerSize.height - 29 - 24
                : undefined
            }
          />
        </React.Suspense>
      </Flex>
      <Flex
        direction={"column"}
        itemAlign={"start"}
        r="2xl"
        className="oui-relative oui-h-full oui-bg-base-9"
      >
        <Title title={t("trading.lastTrades")} className="oui-px-3" />
        <React.Suspense fallback={null}>
          <LastTradesWidget
            symbol={props.symbol}
            style={{
              height:
                props.containerSize && props.containerSize.height - 29 - 24,
            }}
            classNames={{ listHeader: "oui-px-3", list: "oui-px-3" }}
          />
        </React.Suspense>
      </Flex>
    </Grid>
  );
};

const TabLayout: React.FC<OrderBookAndTradesState> = (props) => {
  const { t } = useTranslation();

  return (
    <Box
      r="2xl"
      className="oui-relative oui-flex oui-h-full oui-flex-col oui-overflow-hidden oui-bg-base-9 [&>div]:oui-flex [&>div]:oui-min-h-0 [&>div]:oui-flex-1 [&>div]:oui-flex-col"
      style={{ maxHeight: props.containerSize?.height }}
    >
      <Tabs
        value={props.tab}
        variant="contained"
        onValueChange={(tab) => {
          props.setTab(tab as any);
        }}
        classNames={{
          // Panel header 44: the panel-kind tabs; the precision chip of the
          // order book sits in its own row directly below the strip.
          tabsListContainer: "oui-h-panel-header oui-shrink-0 oui-bg-base-7",
          trigger: "xl:oui-flex-none xl:oui-px-2 3xl:oui-px-3",
          tabsContent: "oui-min-h-0 oui-flex-1",
        }}
        size="lg"
      >
        <TabPanel value="orderBook" title={t("trading.orderBook")}>
          <React.Suspense fallback={null}>
            <OrderBookWidget
              symbol={props.symbol}
              height={
                props.containerSize
                  ? props.containerSize.height - 29 - 18
                  : undefined
              }
            />
          </React.Suspense>
        </TabPanel>
        <TabPanel value="lastTrades" title={t("trading.lastTrades")}>
          <React.Suspense fallback={null}>
            <LastTradesWidget
              symbol={props.symbol}
              style={{
                height:
                  props.containerSize && props.containerSize.height - 29 - 18,
              }}
              classNames={{
                root: "oui-pt-0",
                listHeader: "oui-px-3",
                list: "oui-px-3",
              }}
            />
          </React.Suspense>
        </TabPanel>
      </Tabs>
    </Box>
  );
};

const Title: React.FC<{ title: string; className?: string }> = (props) => {
  return (
    <Text
      size="sm"
      weight="semibold"
      intensity={98}
      className={cn(
        "oui-flex oui-h-panel-header oui-w-full oui-shrink-0 oui-items-center oui-border-b oui-border-line",
        props.className,
      )}
    >
      {props.title}
    </Text>
  );
};

export const OrderBookAndTrades: React.FC<OrderBookAndTradesState> = (
  props,
) => {
  const { containerRef, containerSize } = props;
  return (
    <div
      ref={containerRef}
      className="oui-trading-orderBookAndTrades oui-h-full"
    >
      {(containerSize?.width ?? 0) >= 572 ? (
        <TwoColLayout {...props} />
      ) : (
        <TabLayout {...props} />
      )}
    </div>
  );
};
