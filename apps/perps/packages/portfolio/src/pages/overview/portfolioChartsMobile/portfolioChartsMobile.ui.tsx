/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useId } from "react";
import { Area, AreaChart, ResponsiveContainer } from "@paxeer-network/chart";
import { useTranslation } from "@paxeer-network/i18n";
import { EMPTY_LIST } from "@paxeer-network/types";
import {
  ChevronRightIcon,
  cn,
  EmptyDataState,
  Flex,
  Text,
} from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { usePortfolioChartsState } from ".";

export const PortfolioChartsMobileUI: React.FC<
  ReturnType<typeof usePortfolioChartsState> & {
    data: any[];
    invisible?: boolean;
  }
> = (props) => {
  const {
    data,
    invisible,
    figuresInvisible,
    todaysPnl,
    todaysRoi,
    todaysVol,
    visible,
    onPerformanceClick,
  } = props;
  const { t } = useTranslation();
  const colorId = useId();
  return (
    <Flex
      width={"100%"}
      direction="column"
      className={cn(
        "oui-relative oui-overflow-hidden oui-border-t oui-border-solid oui-border-line oui-bg-transparent [&>div:first-child]:oui-min-h-14",
      )}
    >
      <Flex width={"100%"} justify={"between"} itemAlign={"center"} py={2}>
        <Flex direction="column" gap={0}>
          <Text size="xs" intensity={54}>
            {t("portfolio.overview.todaysPnl")}
          </Text>
          <Flex justify={"start"} itemAlign={"center"} gapX={1}>
            {/* Rounded like the performance figures; Text.pnl rounds a loss up. */}
            <Text.numeral
              coloring
              size="sm"
              weight="semibold"
              rm={Decimal.ROUND_HALF_UP}
              visible={visible}
            >
              {figuresInvisible || todaysPnl == null ? "--" : todaysPnl}
            </Text.numeral>
            <Text.roi
              coloring
              rule="percentages"
              size="sm"
              weight="semibold"
              prefix={"("}
              suffix={")"}
              visible={visible}
            >
              {figuresInvisible || todaysRoi == null ? "--" : todaysRoi}
            </Text.roi>
          </Flex>
        </Flex>
        <Flex direction="column" gap={0} itemAlign="end">
          <Text size="xs" intensity={54}>
            {t("portfolio.overview.todaysVol")}
          </Text>
          <Text.numeral
            size="sm"
            weight="semibold"
            rule="human"
            dp={2}
            visible={visible}
            prefix="$"
          >
            {figuresInvisible || todaysVol == null ? "--" : todaysVol}
          </Text.numeral>
        </Flex>
      </Flex>

      <Flex
        width={"100%"}
        justify={"center"}
        itemAlign={"center"}
        mb={2}
        className="oui-px-0"
      >
        {invisible || !data.length ? (
          <EmptyDataState className="oui-h-row-dense oui-w-full oui-justify-center oui-gap-y-1 [&_svg]:oui-size-8" />
        ) : (
          <ResponsiveContainer width="100%" height={52}>
            <AreaChart data={data || EMPTY_LIST}>
              {!invisible && (
                <>
                  <defs>
                    <linearGradient id={colorId} x1="0" y1="0" x2="0" y2="1">
                      <stop
                        stopColor="rgb(var(--oui-color-success))"
                        offset="0%"
                        stopOpacity={0.5}
                      />
                      <stop
                        stopColor="rgb(var(--oui-color-success))"
                        offset="100%"
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <Area
                    type="natural"
                    dataKey="account_value"
                    stroke="rgb(var(--oui-color-trading-profit))"
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                    fill={`url(#${colorId})`}
                  />
                </>
              )}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </Flex>

      <Flex width={"100%"} justify={"start"} itemAlign={"center"}>
        <Text
          size="sm"
          intensity={80}
          className="oui-flex oui-h-14 oui-w-full oui-cursor-pointer oui-items-center oui-justify-between oui-gap-1 oui-border-y oui-border-solid oui-border-line oui-font-semibold"
          onClick={onPerformanceClick}
        >
          {t("portfolio.overview.performance")}
          <ChevronRightIcon className="oui-text-base-contrast-36" />
        </Text>
      </Flex>
    </Flex>
  );
};
