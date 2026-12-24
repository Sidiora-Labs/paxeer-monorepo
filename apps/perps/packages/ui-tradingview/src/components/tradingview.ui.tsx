import React, { forwardRef } from "react";
import { useTranslation } from "@paxeer-network/i18n";
import { Box, cn, Divider, Flex, useScreen } from "@paxeer-network/ui";
import { IndicatorsIcon, SettingIcon } from "../icons";
import type { TradingviewUIPropsInterface } from "../type";
import { NoTradingview } from "./noTradingview";
import TopBar from "./topBar";
import {
  InjectableChartOverlay,
  InjectableTradingviewDesktop,
} from "./tradingview.injectable";

import LineType from "./lineType";

import { TimeInterval } from "./timeInterval";

import { MobileDisplayControl } from "./displayControl";

import { DesktopDisplayControl } from "./displayControl";
import { shouldRenderCustomSeriesLegend } from "./tradingview.legend";

type MobileTopBarProps = Pick<
  TradingviewUIPropsInterface,
  | "interval"
  | "changeInterval"
  | "displayControlState"
  | "changeDisplaySetting"
  | "openChartIndicators"
>;

const MobileTopBar: React.FC<MobileTopBarProps> = ({
  interval,
  changeInterval,
  displayControlState,
  changeDisplaySetting,
  openChartIndicators,
}) => {
  return (
    <Flex
      gapX={2}
      width="100%"
      justify="start"
      itemAlign="center"
      className="oui-hide-scrollbar oui-overflow-x-scroll"
    >
      <React.Suspense fallback={null}>
        <TimeInterval
          interval={interval ?? "15"}
          changeInterval={changeInterval}
        />
      </React.Suspense>
      <OperateButton onClick={openChartIndicators}>
        <IndicatorsIcon width={16} height={16} />
      </OperateButton>
      <React.Suspense fallback={null}>
        <MobileDisplayControl
          displayControlState={displayControlState}
          changeDisplayControlState={changeDisplaySetting}
        />
      </React.Suspense>
    </Flex>
  );
};

type DesktopTopBarProps = Pick<
  TradingviewUIPropsInterface,
  | "interval"
  | "changeInterval"
  | "displayControlState"
  | "changeDisplaySetting"
  | "openChartIndicators"
  | "lineType"
  | "changeLineType"
  | "openChartSetting"
  | "fullscreen"
  | "onFullScreenChange"
>;

const DesktopTopBar: React.FC<DesktopTopBarProps> = ({
  interval,
  changeInterval,
  displayControlState,
  changeDisplaySetting,
  openChartIndicators,
  lineType,
  changeLineType,
  openChartSetting,
  fullscreen,
  onFullScreenChange,
}) => {
  return (
    <Flex justify={"between"} itemAlign={"center"} width={"100%"}>
      <Flex itemAlign={"center"}>
        <React.Suspense fallback={null}>
          <TimeInterval
            interval={interval ?? "1"}
            changeInterval={changeInterval}
          />
        </React.Suspense>
        <Divider
          direction="vertical"
          className="oui-h-4"
          mx={2}
          intensity={8}
        />
        <Flex justify="start" itemAlign="center" gap={1}>
          <React.Suspense fallback={null}>
            <DesktopDisplayControl
              displayControlState={displayControlState}
              changeDisplayControlState={changeDisplaySetting}
            />
          </React.Suspense>
          <OperateButton onClick={openChartIndicators}>
            <IndicatorsIcon width={16} height={16} />
          </OperateButton>
          <React.Suspense fallback={null}>
            <LineType lineType={lineType} changeLineType={changeLineType} />
          </React.Suspense>
          <OperateButton onClick={openChartSetting}>
            <SettingIcon width={16} height={16} />
          </OperateButton>
        </Flex>
      </Flex>
      <Flex itemAlign={"center"}>
        {fullscreen ? (
          <ZoomOutIcon
            className="oui-size-4 oui-cursor-pointer oui-text-base-contrast-54 hover:oui-text-base-contrast"
            onClick={onFullScreenChange}
          />
        ) : (
          <ZoomInIcon
            className="oui-size-4 oui-cursor-pointer oui-text-base-contrast-54 hover:oui-text-base-contrast"
            onClick={onFullScreenChange}
          />
        )}
      </Flex>
    </Flex>
  );
};

const OperateButton: React.FC<
  React.PropsWithChildren<{ onClick?: React.MouseEventHandler<HTMLElement> }>
> = ({ children, onClick }) => {
  return (
    <Box
      onClick={onClick}
      className="oui-flex oui-h-9 oui-shrink-0 oui-cursor-pointer oui-items-center oui-justify-center oui-rounded-full oui-bg-base-6 oui-px-3 oui-text-base-contrast-80 hover:oui-bg-base-contrast-6 hover:oui-text-base-contrast xl:oui-h-control-xs xl:oui-bg-transparent xl:oui-px-2 xl:oui-text-base-contrast-54 xl:hover:oui-bg-base-contrast-6 xl:hover:oui-text-base-contrast"
    >
      {children}
    </Box>
  );
};

export const ZoomOutIcon: React.FC<React.SVGProps<SVGSVGElement>> = (props) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 18 18"
      fill="currentColor"
      {...props}
    >
      <path d="M15.0008 2.24304C14.8088 2.24304 14.6085 2.30755 14.4615 2.4538L11.2508 5.66455V3.74304H9.75079V7.49304C9.75079 7.90704 10.0868 8.24304 10.5008 8.24304H14.2508V6.74304H12.3285L15.54 3.53229C15.8325 3.23904 15.8325 2.74705 15.54 2.4538C15.393 2.30755 15.1928 2.24304 15.0008 2.24304ZM3.7508 9.74303V11.243H5.67231L2.46156 14.4538C2.16906 14.747 2.16906 15.239 2.46156 15.5323C2.75481 15.8248 3.2468 15.8248 3.54005 15.5323L6.7508 12.3215V14.243H8.25079V10.493C8.25079 10.079 7.9148 9.74303 7.5008 9.74303H3.7508Z" />
    </svg>
  );
};

export const ZoomInIcon: React.FC<React.SVGProps<SVGSVGElement>> = (props) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 18 18"
      fill="currentColor"
      {...props}
    >
      <path d="M7.49219 9.74304C7.30026 9.74304 7.09964 9.80755 6.95309 9.9538L3.74219 13.1646V11.243H2.24219V14.993C2.24219 15.407 2.57796 15.743 2.99219 15.743H6.74219V14.243H4.82031L8.03121 11.0323C8.32416 10.739 8.32416 10.247 8.03121 9.9538C7.88481 9.80755 7.68404 9.74304 7.49219 9.74304ZM11.2509 2.24304V3.74304H13.1728L9.96186 6.9538C9.66899 7.24705 9.66899 7.73904 9.96186 8.03229C10.2547 8.32479 10.7471 8.32479 11.04 8.03229L14.2509 4.82153V6.74304H15.7509V2.99304C15.7509 2.57904 15.4151 2.24304 15.0009 2.24304H11.2509Z" />
    </svg>
  );
};

export const TradingviewUI = forwardRef<
  HTMLDivElement,
  TradingviewUIPropsInterface
>((props, ref) => {
  const {
    chartRef,
    interval,
    changeDisplaySetting,
    displayControlState,
    tradingViewScriptSrc,
    changeInterval,
    lineType,
    changeLineType,
    openChartSetting,
    openChartIndicators,
    onFullScreenChange,
    direction = "ltr",
  } = props;

  const { isMobile } = useScreen();
  const { t } = useTranslation();

  return (
    <div
      ref={ref}
      dir={direction}
      className={cn(
        "oui-tradingview-root oui-relative oui-size-full",
        props.classNames?.root,
      )}
    >
      {!tradingViewScriptSrc ? (
        <NoTradingview />
      ) : (
        <div
          dir={direction}
          className={cn(
            "oui-absolute oui-inset-0 oui-z-[1] oui-flex oui-flex-col",
            props.classNames?.content,
          )}
        >
          <TopBar>
            {isMobile ? (
              <MobileTopBar
                interval={interval}
                changeInterval={changeInterval}
                displayControlState={displayControlState}
                changeDisplaySetting={changeDisplaySetting}
                openChartIndicators={openChartIndicators}
              />
            ) : (
              <DesktopTopBar
                interval={interval}
                changeInterval={changeInterval}
                displayControlState={displayControlState}
                changeDisplaySetting={changeDisplaySetting}
                openChartIndicators={openChartIndicators}
                lineType={lineType}
                changeLineType={changeLineType}
                openChartSetting={openChartSetting}
                fullscreen={props.fullscreen}
                onFullScreenChange={onFullScreenChange}
              />
            )}
          </TopBar>
          <div className="oui-relative oui-min-h-0 oui-flex-1">
            <InjectableTradingviewDesktop {...props} />
            {shouldRenderCustomSeriesLegend(isMobile, props.symbol) && (
              <div
                aria-label={`${props.symbol} ${interval ?? "1"} ${t("tradingView.index")}`}
                data-testid="tradingview-series-legend"
                className="oui-pointer-events-none oui-absolute oui-left-3 oui-top-2 oui-z-[3] oui-flex oui-items-center oui-gap-2 oui-rounded oui-bg-base-9/80 oui-px-2 oui-py-1 oui-text-xs oui-text-base-contrast-80"
              >
                <span className="oui-font-medium oui-text-base-contrast">
                  {props.symbol}
                </span>
                <span>{interval ?? "1"}</span>
                <span>{t("tradingView.index")}</span>
              </div>
            )}
            {props.readyWidget && props.symbol && (
              <div className="oui-pointer-events-none oui-absolute oui-inset-0 oui-z-[2]">
                <InjectableChartOverlay
                  widget={props.readyWidget}
                  symbol={props.symbol}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
