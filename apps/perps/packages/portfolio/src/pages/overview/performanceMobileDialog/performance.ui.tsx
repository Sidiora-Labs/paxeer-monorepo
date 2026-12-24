/* eslint-disable @typescript-eslint/no-explicit-any */
import React from "react";
import {
  AssetLineChart,
  PnlAreaChart,
  PnLBarChart,
  PnlLineChartProps,
  VolBarChart,
  VolumeAreaChart,
} from "@paxeer-network/chart";
import { useTranslation } from "@paxeer-network/i18n";
import { Tabs, TabPanel, Flex, Text, EmptyDataState } from "@paxeer-network/ui";
import type { UsePerformanceScriptReturn } from "../performance/performance.script";
import {
  PeriodType,
  useAssetsHistoryDataReturn,
} from "../shared/useAssetHistory";

const responsiveProps: PnlLineChartProps["responsiveContainerProps"] = {
  width: "100%",
  minHeight: 144,
  aspect: 2.5,
};

export const PerformanceMobileUI: React.FC<
  Pick<
    useAssetsHistoryDataReturn & UsePerformanceScriptReturn,
    | "data"
    | "curPeriod"
    | "aggregateValue"
    | "onPeriodChange"
    | "invisible"
    | "visible"
    | "createFakeData"
    | "period"
    | "historyFailed"
    | "historyLoading"
    | "balanceData"
  >
> = (props) => {
  const { t } = useTranslation();
  const {
    data,
    aggregateValue,
    visible,
    invisible,
    curPeriod,
    period,
    onPeriodChange,
    historyFailed,
    historyLoading,
    balanceData,
  } = props;

  const mergedData = data;
  const balanceRows = balanceData ?? [];

  const volumeData = React.useMemo(
    () =>
      (mergedData ?? []).map((d) => ({
        ...d,
        volume: d.perp_volume ?? 0,
      })),
    [mergedData],
  );

  return (
    <div>
      <Tabs
        value={period}
        defaultValue={PeriodType.WEEK}
        variant="contained"
        size="xl"
        classNames={{
          tabsList: "oui-justify-between oui-gap-x-2 oui-pb-3",
          trigger:
            "oui-h-9 oui-w-1/3 oui-bg-transparent oui-text-base-contrast-54 hover:oui-bg-base-6 data-[state=active]:oui-bg-primary/[0.12] data-[state=active]:oui-text-primary",
        }}
        onValueChange={(value) => onPeriodChange(value as PeriodType)}
      >
        <TabPanel
          title={t("common.select.7d")}
          value={PeriodType.WEEK}
          className="oui-min-h-40"
        >
          {invisible ||
          historyFailed ||
          historyLoading ||
          !balanceRows.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <AssetLineChart
              data={balanceRows}
              invisible={invisible || balanceRows.length < 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
        <TabPanel
          title={t("common.select.30d")}
          value={PeriodType.MONTH}
          className="oui-min-h-40"
        >
          {invisible ||
          historyFailed ||
          historyLoading ||
          !balanceRows.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <AssetLineChart
              data={balanceRows}
              invisible={invisible || balanceRows.length < 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
        <TabPanel
          title={t("common.select.90d")}
          value={PeriodType.QUARTER}
          className="oui-min-h-40"
        >
          {invisible ||
          historyFailed ||
          historyLoading ||
          !balanceRows.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <AssetLineChart
              data={balanceRows}
              invisible={invisible || balanceRows.length < 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
      </Tabs>
      <Flex justify="between" itemAlign="center" gap={2} my={4}>
        <Flex
          gap={1}
          direction="column"
          itemAlign="start"
          className="oui-w-1/3 oui-rounded-xl oui-bg-base-9 oui-px-3 oui-py-2"
        >
          <Text className="oui-truncate" intensity={54} size="2xs">
            {t("portfolio.overview.performance.roi", { period: curPeriod })}
          </Text>
          <Text.numeral size="sm" visible={visible} rule="percentages" coloring>
            {invisible ||
            historyFailed ||
            historyLoading ||
            aggregateValue.roi == null
              ? "--"
              : aggregateValue.roi}
          </Text.numeral>
        </Flex>
        <Flex
          gap={1}
          direction="column"
          itemAlign="start"
          className="oui-w-1/3 oui-rounded-xl oui-bg-base-9 oui-px-3 oui-py-2"
        >
          <Text className="oui-truncate" intensity={54} size="2xs">
            {t("portfolio.overview.performance.pnl", { period: curPeriod })}
          </Text>
          <Text.numeral size="sm" visible={visible} coloring showIdentifier>
            {invisible || historyFailed || historyLoading
              ? "--"
              : aggregateValue.pnl}
          </Text.numeral>
        </Flex>
        <Flex
          gap={1}
          direction="column"
          itemAlign="start"
          className="oui-w-1/3 oui-rounded-xl oui-bg-base-9 oui-px-3 oui-py-2"
        >
          <Text className="oui-truncate" intensity={54} size="2xs">
            {t("portfolio.overview.performance.volume", { period: curPeriod })}
          </Text>
          <Text.numeral size="sm" visible={visible} coloring={false}>
            {invisible || historyFailed || historyLoading
              ? "--"
              : aggregateValue.vol}
          </Text.numeral>
        </Flex>
      </Flex>
      <Tabs
        defaultValue={"dailyPnl"}
        variant="text"
        size="md"
        showScrollIndicator
      >
        <TabPanel
          value={"dailyPnl"}
          title={t("portfolio.overview.performance.dailyPnl")}
          className="oui-min-h-40 oui-pt-3"
        >
          {invisible || !data.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <PnLBarChart
              data={mergedData}
              invisible={invisible || (mergedData?.length ?? 0) <= 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
        <TabPanel
          value={"cumulativePnl"}
          title={t("portfolio.overview.performance.cumulativePnl")}
          className="oui-min-h-40 oui-pt-3"
        >
          {invisible || !data.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <PnlAreaChart
              data={mergedData}
              invisible={invisible || (mergedData?.length ?? 0) <= 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
        <TabPanel
          value={"dailyVolume"}
          title={t("portfolio.overview.performance.dailyVolume")}
          className="oui-min-h-40 oui-pt-3"
        >
          {invisible || !data.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <VolBarChart
              data={volumeData}
              invisible={invisible || (mergedData?.length ?? 0) <= 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
        <TabPanel
          value={"cumulativeVolume"}
          title={t("portfolio.overview.performance.cumulativeVolume")}
          className="oui-min-h-40 oui-pt-3"
        >
          {invisible || !data.length ? (
            <EmptyDataState className="oui-min-h-40 oui-justify-center" />
          ) : (
            <VolumeAreaChart
              data={mergedData}
              invisible={invisible || (mergedData?.length ?? 0) <= 2}
              responsiveContainerProps={responsiveProps}
            />
          )}
        </TabPanel>
      </Tabs>
    </div>
  );
};
