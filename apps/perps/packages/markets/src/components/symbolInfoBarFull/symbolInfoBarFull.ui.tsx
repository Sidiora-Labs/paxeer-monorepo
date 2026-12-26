import { MarketPrice } from "@paxeer-network/ui/marketPause";
import { useMarketPause } from "@paxeer-network/paxeer-backend/marketPause";
import React, { ReactNode, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  useBadgeBySymbol,
  useFundingRate,
  useSymbolsInfo,
} from "@paxeer-network/hooks";
import { useTranslation } from "@paxeer-network/i18n";
import {
  TokenIcon,
  Flex,
  Text,
  cn,
  Divider,
  NewsFillIcon,
  Box,
  Tooltip,
  WarningIcon,
  useScreen,
} from "@paxeer-network/ui";
import { CloseIcon } from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import {
  ArrowLeftIcon,
  FavoritesIcon2,
  TriangleDownIcon,
  UnFavoritesIcon2,
} from "../../icons";
import { FundingRateHintWidget } from "../fundingRateHint";
import type { MarketsProviderProps } from "../marketsProvider";
import { SymbolBadge } from "../symbolBadge";
import { SymbolDisplay } from "../symbolDisplay";
import { RwaTooltip } from "./rwaTooltip";
import type { UseSymbolInfoBarFullScriptReturn } from "./symbolInfoBarFull.script";

import { DropDownMarketsWidget } from "../dropDownMarkets";

import { FavoritesDropdownMenuWidget } from "../favoritesDropdownMenu";

import { DataItem } from "./dataItem.ui";

const RISK_NOTICE_LEARN_MORE_URL =
  "https://paxeer-network.network/docs/introduction/trade-on-paxeer-network/permissionless-listing";

/** Part 1: Community-listed risk notice banner */
export const SymbolInfoBarRiskNotice: React.FC<{
  className?: string;
  visible: boolean;
  symbolWithBroker: string;
  brokerName: string;
  isPreTge?: boolean;
  /** When true, height follows content instead of fixed 46px (e.g. for mobile) */
  autoHeight?: boolean;
}> = ({
  className,
  visible,
  symbolWithBroker,
  brokerName,
  isPreTge,
  autoHeight,
}) => {
  const { t } = useTranslation();
  if (!visible) return null;
  const contentKey = isPreTge
    ? "markets.symbolInfoBar.riskNotice.preLaunch.content"
    : "markets.symbolInfoBar.riskNotice.content";
  return (
    <a
      href={RISK_NOTICE_LEARN_MORE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "oui-symbol-info-bar-risk-notice oui-w-full oui-bg-warning-darken/10 oui-rounded-none oui-text-warning-darken hover:oui-cursor-pointer oui-block",
        className,
      )}
    >
      <Flex
        itemAlign="center"
        gap={2}
        className={
          autoHeight ? "oui-min-h-0 oui-py-2 oui-px-2" : "oui-h-12 oui-px-3"
        }
      >
        <WarningIcon className="oui-shrink-0 oui-size-4 oui-text-warning-darken" />
        <Text size="xs" className="oui-text-warning-darken oui-flex-1">
          {t(contentKey, {
            symbolWithBroker,
            brokerName,
          })}{" "}
          <span className="oui-underline">{t("common.learnMore")}</span>
        </Text>
      </Flex>
    </a>
  );
};

/** Part 2: Desktop info bar (favorites, symbol, mark price, scrollable data area) */
type SymbolInfoBarDesktopProps = {
  className?: string;
  trailing?: ReactNode;
  leftSection: ReactNode;
  priceSection: ReactNode;
  scrollableContent: ReactNode;
  containerRef: React.LegacyRef<HTMLDivElement>;
  leadingVisible: boolean;
  tailingVisible: boolean;
  onScroll: (direction: string) => void;
};

const SymbolInfoBarDesktop: React.FC<SymbolInfoBarDesktopProps> = ({
  className,
  trailing,
  leftSection,
  priceSection,
  scrollableContent,
  containerRef,
  leadingVisible,
  tailingVisible,
  onScroll,
}) => (
  <Flex
    px={4}
    className={cn(
      "oui-symbol-info-bar-desktop",
      "oui-font-semibold",
      "oui-flex-1 oui-w-full oui-min-h-14",
      className,
    )}
    style={{
      transform: "translateZ(0)",
      willChange: "transform",
    }}
  >
    <Flex
      gapX={8}
      className={cn(
        "oui-h-full oui-min-w-0 oui-flex-1 oui-overflow-auto",
        // in the top bar's band: 24 between pair, price and stats under 1680, 32 from 1680
        "group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-gap-x-6 group-has-[.oui-main-nav-band:not(:empty)]/main-nav:4xl:oui-gap-x-8",
      )}
    >
      <Flex
        gapX={1}
        className="oui-flex-none oui-shrink-0 group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-gap-x-0"
      >
        {leftSection}
      </Flex>
      <Divider className="oui-hidden" direction="vertical" intensity={8} />
      {priceSection}
      <div className="oui-relative oui-h-full oui-overflow-auto">
        <div
          ref={containerRef}
          className="oui-hide-scrollbar oui-h-full oui-overflow-x-auto"
        >
          {scrollableContent}
        </div>
        <ScrollIndicator leading onClick={onScroll} visible={leadingVisible} />
        <ScrollIndicator tailing onClick={onScroll} visible={tailingVisible} />
      </div>
    </Flex>
    {/* the trailing controls keep their width so they never cover a stat */}
    {trailing && (
      <Flex
        itemAlign="center"
        gapX={2}
        className="oui-shrink-0 [&>*]:oui-ms-0 [&>*]:oui-ml-0"
      >
        {trailing}
      </Flex>
    )}
  </Flex>
);

export type Layout = "left" | "right";

export type SymbolInfoBarFullProps = Pick<
  MarketsProviderProps,
  "onSymbolChange"
> &
  UseSymbolInfoBarFullScriptReturn & {
    className?: string;
    trailing?: ReactNode;
    closeCountdown?: () => void;
    showCountdown?: boolean;
  };

export const SymbolInfoBarFull: React.FC<SymbolInfoBarFullProps> = (props) => {
  const {
    symbol,
    isFavorite,
    favorite,
    data,
    quotoDp,
    quoteTick,
    openInterest,
    containerRef,
    leadingElementRef,
    tailingElementRef,
    leadingVisible,
    tailingVisible,
    onScoll,
    fundingPeriod,
    capFunding,
    floorFunding,
    isRwa,
    open,
    closeTimeInterval,
    openTimeInterval,
    closeCountdown,
    showCountdown,
  } = props;

  const { t } = useTranslation();
  const { isDesktop } = useScreen();
  const pause = useMarketPause(symbol);
  // At 1024 and wider the bar row goes into the top bar's band target when the top bar provides one;
  // the trading page mounts this widget only after the top bar is in the document.
  const band = useMemo(
    () =>
      isDesktop && typeof document !== "undefined"
        ? document.querySelector<HTMLElement>(".oui-main-nav-band")
        : null,
    [isDesktop],
  );
  // In the band the stats strip ends after the last stat that fits whole, with room for its arrow after it, so no stat
  // shows cut; the rest stays behind the arrow. Only inline sizes of the strip are set; nothing re-renders.
  useEffect(() => {
    const scroller = containerRef.current;
    const strip = scroller?.parentElement;
    const row = strip?.parentElement;
    const stats = scroller?.firstElementChild;
    if (!band || !scroller || !strip || !row || !stats) return;
    const fit = () => {
      const room =
        row.getBoundingClientRect().right -
        scroller.getBoundingClientRect().left;
      const start = stats.getBoundingClientRect().left;
      const ends = Array.from(stats.children).map(
        (item) => item.getBoundingClientRect().right - start,
      );
      if (!ends.length || ends[ends.length - 1] <= room) {
        scroller.style.maxWidth = "";
        strip.style.paddingInlineEnd = "";
        return;
      }
      const whole = ends.filter((end) => end <= room - 16);
      scroller.style.maxWidth = `${whole.length ? whole[whole.length - 1] : 0}px`;
      strip.style.paddingInlineEnd = "16px";
    };
    fit();
    // the band's width, the pair and price before the strip, and the stats' own width (sized to their content)
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    observer.observe(stats);
    Array.from(row.children).forEach((item) => {
      if (item !== strip) observer.observe(item);
    });
    return () => {
      observer.disconnect();
      scroller.style.maxWidth = "";
      strip.style.paddingInlineEnd = "";
    };
  }, [band, containerRef, pause]);
  const symbolsInfo = useSymbolsInfo();
  const { brokerId, brokerName, brokerNameRaw, displaySymbolName } =
    useBadgeBySymbol(symbol);
  const isPreTge = Boolean(symbolsInfo[symbol]?.("is_pretge"));
  const isCommunityListed = Boolean(brokerId ?? brokerName);
  const baseFromSymbol = symbol?.split("_")[1] ?? symbol;
  const symbolWithBroker =
    brokerName != null
      ? `${baseFromSymbol}-${brokerNameRaw}`
      : (displaySymbolName ?? symbol);

  const favoriteIcon = (
    <React.Suspense fallback={null}>
      <FavoritesDropdownMenuWidget row={{ symbol }} favorite={favorite}>
        <Flex
          width={12}
          height={12}
          justify="center"
          itemAlign="center"
          className="oui-me-1 oui-cursor-pointer"
        >
          {isFavorite ? (
            <FavoritesIcon2 className="oui-size-3 oui-text-warning-darken" />
          ) : (
            <UnFavoritesIcon2 className="oui-size-3 oui-text-base-contrast-36 hover:oui-text-warning-darken" />
          )}
        </Flex>
      </FavoritesDropdownMenuWidget>
    </React.Suspense>
  );

  const symbolView = (
    <React.Suspense fallback={null}>
      <Flex
        direction="column"
        itemAlign="start"
        className="oui-shrink-0 oui-gap-y-0.5"
      >
        <DropDownMarketsWidget
          contentClassName="oui-w-[620px] oui-h-[496px]"
          symbol={props.symbol}
          onSymbolChange={props.onSymbolChange}
        >
          <Flex direction="column" gap={1}>
            <Flex
              gapX={2}
              className="oui-h-control-sm oui-cursor-pointer oui-rounded-full oui-pe-2 hover:oui-bg-base-6"
            >
              <TokenIcon symbol={symbol} className="oui-size-6" />
              <SymbolDisplay
                formatString="base"
                size="base"
                className="oui-text-base oui-font-semibold oui-text-base-contrast [&_span]:oui-text-base"
                showBadge={false}
              >
                {symbol}
              </SymbolDisplay>
              <TriangleDownIcon className="oui-size-3 oui-text-base-contrast-54" />
            </Flex>
          </Flex>
        </DropDownMarketsWidget>
        <Flex gap={1}>
          <SymbolBadge symbol={symbol} />
          {isRwa && (
            <RwaTooltip
              isRwa={isRwa}
              open={open}
              closeTimeInterval={closeTimeInterval}
              openTimeInterval={openTimeInterval}
            />
          )}
        </Flex>
      </Flex>
    </React.Suspense>
  );

  const price = (
    <Text.numeral
      dp={quotoDp ?? 2}
      tick={quoteTick}
      currency="$"
      size="xl"
      weight="semibold"
      intensity={98}
      className="oui-data-value oui-num"
    >
      {data?.["mark_price"]}
    </Text.numeral>
  );

  const amount = pause ? undefined : data?.["24h_change"];
  const change = (
    <>
      <Text.numeral coloring rm={Decimal.ROUND_DOWN} showIdentifier>
        {amount != null && Math.abs(amount) < 0.01 ? 0 : amount}
      </Text.numeral>
      <Text intensity={36}>/</Text>
      <Text.numeral
        rule="percentages"
        coloring
        rm={Decimal.ROUND_DOWN}
        showIdentifier
      >
        {pause ? undefined : data?.change}
      </Text.numeral>
    </>
  );

  const leftSection = (
    <>
      {favoriteIcon}
      {symbolView}
    </>
  );

  const priceSection = (
    <Tooltip
      content={t("markets.symbolInfoBar.Mark.tooltip")}
      className="oui-max-w-60"
    >
      <span className="oui-cursor-pointer oui-border-b oui-border-dashed oui-border-line-12 oui-inline-block">
        {price}
      </span>
    </Tooltip>
  );

  const scrollableContent = (
    <Flex
      gapX={8}
      height="100%"
      // in the top bar's band the stats sit 24 apart under 1680 and 32 from 1680, in a row as wide as its content
      className="group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-w-max group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-gap-x-6 group-has-[.oui-main-nav-band:not(:empty)]/main-nav:4xl:oui-gap-x-8"
    >
      <div ref={leadingElementRef}>
        <React.Suspense fallback={null}>
          <DataItem label={t("markets.column.24hChange")} value={change} />
        </React.Suspense>
      </div>
      <React.Suspense fallback={null}>
        <DataItem
          label={t("markets.symbolInfoBar.Mark")}
          value={
            <Text.numeral
              dp={quotoDp}
              tick={quoteTick}
              data-testid="oui-testid-tokenInfo-markPrice-value"
            >
              {pause ? undefined : data?.["mark_price"]}
            </Text.numeral>
          }
          hint={t("markets.symbolInfoBar.Mark.tooltip")}
        />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <DataItem
          label={t("markets.symbolInfoBar.Index")}
          value={
            <Text.numeral dp={quotoDp} tick={quoteTick}>
              {pause ? undefined : data?.["index_price"]}
            </Text.numeral>
          }
          hint={t("markets.symbolInfoBar.Index.tooltip")}
        />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <DataItem
          label={t("markets.symbolInfoBar.24hVolume")}
          value={
            <Text.numeral rule="human" dp={2}>
              {data?.["24h_amount"]}
            </Text.numeral>
          }
          hint={t("markets.symbolInfoBar.24hVolume.tooltip")}
        />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <DataItem
          label={t("markets.symbolInfoBar.predFundingRate")}
          value={<FundingRate symbol={symbol} />}
          hint={<FundingRateHintWidget symbol={symbol} />}
        />
      </React.Suspense>
      <div ref={tailingElementRef}>
        <React.Suspense fallback={null}>
          <DataItem
            label={t("markets.openInterest")}
            value={
              <>
                <Text.numeral rule="human" dp={2}>
                  {openInterest}
                </Text.numeral>
                <Text intensity={36}>{` USDL`}</Text>
              </>
            }
            hint={t("markets.openInterest.tooltip")}
          />
        </React.Suspense>
      </div>
    </Flex>
  );

  const barRow = (
    <SymbolInfoBarDesktop
      className={cn(props.className, band && "oui-px-1 oui-pe-0")}
      trailing={props.trailing}
      leftSection={leftSection}
      priceSection={
        pause ? (
          <div className="oui-w-[28rem] oui-shrink-0">
            <MarketPrice symbol={symbol} />
          </div>
        ) : (
          priceSection
        )
      }
      scrollableContent={scrollableContent}
      containerRef={containerRef}
      leadingVisible={leadingVisible}
      tailingVisible={tailingVisible}
      onScroll={onScoll}
    />
  );

  return (
    <Flex
      direction="column"
      className={cn("oui-w-full", !band && "oui-h-full")}
      gapY={1}
    >
      {/* autoHeight: banner text can wrap — fixed 46px row spilled over the chart in compact hosts */}
      <SymbolInfoBarRiskNotice
        visible={isCommunityListed}
        symbolWithBroker={symbolWithBroker}
        brokerName={brokerNameRaw ?? brokerName ?? ""}
        isPreTge={isPreTge}
        autoHeight
      />
      {band ? createPortal(barRow, band) : barRow}
      {/* Part 3: RWA countdown */}
      {showCountdown && (
        <RwaCountdown
          closeCountdown={closeCountdown}
          isRwa={isRwa}
          open={open}
          closeTimeInterval={closeTimeInterval}
        />
      )}
    </Flex>
  );
};

type ScrollIndicatorProps = {
  tailing?: boolean;
  leading?: boolean;
  visible?: boolean;
  onClick?: (direction: string) => void;
};

const ScrollIndicator: React.FC<ScrollIndicatorProps> = (props) => {
  const { visible, leading, tailing, onClick } = props;
  if (!visible) {
    return null;
  }

  return (
    <button
      onClick={() => {
        onClick?.(leading ? "left" : "right");
      }}
      style={{
        background:
          "linear-gradient(90deg, rgb(var(--oui-color-base-10)) 0%, rgb(var(--oui-color-base-10) / 0.60) 65%, rgb(var(--oui-color-base-10) / 0.00) 100%)",
      }}
      className={cn(
        "oui-flex oui-w-20 oui-items-center",
        "oui-absolute oui-inset-y-0 oui-rounded-s",
        leading && "oui-start-0 oui-ps-1",
        tailing && "oui-end-0 oui-rotate-180 oui-pe-1",
        // in the top bar's band the arrow is only its 16 icon, so it lies over no more than the strip's last 16
        "group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-w-4 group-has-[.oui-main-nav-band:not(:empty)]/main-nav:oui-p-0",
      )}
    >
      <ArrowLeftIcon className="oui-text-base-contrast-54 hover:oui-text-base-contrast-80" />
    </button>
  );
};

const FundingRate: React.FC<{ symbol: string }> = ({ symbol }) => {
  const data = useFundingRate(symbol);

  return (
    <div>
      {data.est_funding_rate === null ? (
        "--"
      ) : (
        <Text.numeral unit="%" dp={4} intensity={98}>
          {data.est_funding_rate}
        </Text.numeral>
      )}
      {data.showCountdown && (
        <Text size="xs" intensity={54} className="oui-num oui-font-normal">
          {` in ${data.countDown}`}
        </Text>
      )}
    </div>
  );
};

const RwaCountdown: React.FC<{
  closeCountdown?: () => void;
  isRwa: boolean;
  open: boolean | undefined;
  closeTimeInterval: number | undefined;
}> = ({ closeCountdown, isRwa, open, closeTimeInterval }) => {
  const { t } = useTranslation();
  if (
    !isRwa ||
    closeTimeInterval === undefined ||
    open === undefined ||
    closeTimeInterval > 30 * 60
  ) {
    return null;
  }
  if (!open) {
    return null;
  }

  const minutes = closeTimeInterval ? Math.floor(closeTimeInterval / 60) : 0;
  const minutesStr = minutes.toString().padStart(2, "0");
  const seconds = closeTimeInterval ? closeTimeInterval % 60 : 0;
  const secondsStr = seconds.toString().padStart(2, "0");

  return (
    <Flex
      itemAlign="center"
      px={2}
      r="lg"
      className="oui-w-full oui-text-warning-darken oui-bg-warning-darken/15 oui-flex-1 oui-my-2 oui-text-sm"
    >
      <Flex className="oui-w-full oui-pe-2">
        <NewsFillIcon className="oui-text-warning-darken" size={16} />
        <Flex>
          {t("trading.rwa.countdown.title")}
          <Flex className="oui-text-base-contrast-54 oui-text-xs oui-font-normal">
            <Box
              ml={2}
              className="oui-bg-base-7 oui-px-1 oui-rounded-md oui-text-base-contrast oui-min-w-6 oui-text-center oui-text-xs"
            >
              {minutesStr}
            </Box>
            {t("common.minuteShort")}
            {" : "}
            <Box
              ml={1}
              className="oui-bg-base-7 oui-px-1 oui-rounded-md oui-text-base-contrast oui-min-w-6 oui-text-center oui-text-xs"
            >
              {secondsStr}
            </Box>
            {t("common.secondShort")}
          </Flex>
        </Flex>
      </Flex>

      <button className="oui-cursor-pointer" onClick={closeCountdown}>
        <CloseIcon className="oui-text-base-contrast" size={16} opacity={1} />
      </button>
    </Flex>
  );
};
