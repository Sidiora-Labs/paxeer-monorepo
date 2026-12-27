import { errorMessageForDisplay } from "@paxeer-network/paxeer-backend/core/errors/classify";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useConfig,
  useLocalStorage,
  useMarginModeBySymbol,
  useOrderEntry_deprecated,
  useSymbolsInfo,
  useTickerStream,
  useWS,
} from "@paxeer-network/hooks";
import { LocaleCode, useLocaleCode } from "@paxeer-network/i18n";
import { WS } from "@paxeer-network/net";
import {
  MarginMode,
  OrderSide,
  OrderType,
  TradingviewFullscreenKey,
} from "@paxeer-network/types";
import {
  cue,
  modal,
  toast,
  useDocumentDirection,
  usePaxeerNetworkTheme,
  useScreen,
} from "@paxeer-network/ui";
import { Decimal } from "@paxeer-network/utils";
import { useCssVariables } from "../hooks/useCssVariables";
import getBrokerAdapter from "../tradingviewAdapter/broker/getBrokerAdapter";
import {
  IChartingLibraryWidget,
  LibrarySymbolInfo,
  LoadingScreenOptions,
} from "../tradingviewAdapter/charting_library";
import { Datafeed } from "../tradingviewAdapter/datafeed/datafeed";
import { WebsocketService } from "../tradingviewAdapter/datafeed/websocket.service";
import useBroker from "../tradingviewAdapter/hooks/useBroker";
import useCreateRenderer from "../tradingviewAdapter/hooks/useCreateRenderer";
import brokerHostHandler from "../tradingviewAdapter/renderer/brokerHostHandler";
import { Widget, WidgetProps } from "../tradingviewAdapter/widget";
import {
  DisplayControlSettingInterface,
  TradingviewWidgetPropsInterface,
} from "../type";
import {
  getOveriides,
  withExchangePrefix,
  withoutExchangePrefix,
  getColorConfig,
  getOverridesConfigHash,
} from "../utils/chart.util";
import { TradingViewSDKLocalstorageKey } from "../utils/common.util";
import { retainTradingViewScript } from "./tradingview.script-loader";

// These widget options are flat maps of primitive values.
const optionValues = (options: object) =>
  JSON.stringify(options, Object.keys(options).sort());

const getChartLocalStorageKey = (suffix: string, isMobile?: boolean) => {
  return isMobile
    ? `paxeerNetwork_tradingview_mobile_${suffix}`
    : `paxeerNetwork_tradingview_${suffix}`;
};

const defaultLocale = (localeCode: LocaleCode) => {
  return localeCode === "id"
    ? "id_ID"
    : localeCode === "tc"
      ? "zh_TW"
      : localeCode === "ar"
        ? "ar"
        : localeCode === "he"
          ? "he_IL"
          : localeCode;
};

export function useTradingviewScript(props: TradingviewWidgetPropsInterface) {
  const {
    scriptSRC: tradingViewScriptSrc,
    libraryPath,
    customCssUrl: tradingViewCustomCssUrl,
    overrides: customerOverrides,
    studiesOverrides: customerStudiesOverrides,
    symbol,
    loadingScreen: customerLoadingScreen,
    mode,
    colorConfig: customerColorConfig,
    locale = defaultLocale,
    classNames,
    enabled_features,
    disabled_features,
    customIndicatorsGetter,
  } = props;

  const localeCode = useLocaleCode();
  const direction = useDocumentDirection();
  const { isMobile } = useScreen();
  const { currentTheme } = usePaxeerNetworkTheme();
  const theme = props.theme ?? currentTheme?.mode ?? "dark";
  const themeColorConfig = currentTheme?.tradingViewColorConfig;
  const cssVariables = useCssVariables(theme, currentTheme);

  const chart = useRef<Widget | null>(null);
  const pendingInterval = useRef<string>();
  const [readyWidget, setReadyWidget] = useState<IChartingLibraryWidget | null>(
    null,
  );
  const apiBaseUrl: string = useConfig("apiBaseUrl") as string;
  const [side, setSide] = useState<OrderSide>(OrderSide.SELL);
  const symbolsInfo = useSymbolsInfo();
  const symbolsInfoRef = useRef(symbolsInfo);
  const [fullscreen, setFullscreen] = useLocalStorage(
    TradingviewFullscreenKey,
    false,
  );

  useEffect(() => {
    symbolsInfoRef.current = symbolsInfo;
  }, [symbolsInfo]);

  const getSymbolCreatedTime = useCallback(
    (symbolInfo: LibrarySymbolInfo): number | undefined => {
      const candidates = [
        symbolInfo.ticker,
        symbolInfo.name,
        ...(symbolInfo.base_name ?? []),
      ]
        .filter(
          (symbolName): symbolName is string =>
            typeof symbolName === "string" && symbolName.length > 0,
        )
        .map((symbolName) => withoutExchangePrefix(symbolName));

      for (const candidate of candidates) {
        const createdTime = symbolsInfoRef.current[candidate]?.("created_time");
        if (typeof createdTime === "number") {
          return createdTime;
        }
      }

      return undefined;
    },
    [],
  );

  const { onSubmit, submitting } = useOrderEntry_deprecated(
    {
      symbol: symbol ?? "",
      side: side,
      order_type: OrderType.MARKET,
    },
    {
      watchOrderbook: true,
    },
  );
  const { marginMode } = useMarginModeBySymbol(symbol ?? "");
  const [displayControlState, setDisplayControlState] =
    useState<DisplayControlSettingInterface>(() => {
      const displaySettingInfo = localStorage.getItem(
        TradingViewSDKLocalstorageKey.displayControlSetting,
      );
      if (displaySettingInfo) {
        return JSON.parse(displaySettingInfo) as DisplayControlSettingInterface;
      }
      return {
        position: true,
        buySell: true,
        limitOrders: true,
        stopOrders: true,
        tpsl: true,
        positionTpsl: true,
        trailingStop: true,
        liquidationPrice: true,
      };
    });

  const [interval, setInterval] = useState<string>(() => {
    const lastUsedInterval = localStorage.getItem(
      TradingViewSDKLocalstorageKey.interval,
    );
    if (!lastUsedInterval) {
      return "15";
    }
    return lastUsedInterval;
  });

  const [lineType, setLineType] = useState<string>(() => {
    const lastUsedLineType = localStorage.getItem(
      TradingViewSDKLocalstorageKey.lineType,
    );
    if (!lastUsedLineType) {
      return "1";
    }
    return lastUsedLineType;
  });

  const colorConfig = useMemo(() => {
    return getColorConfig({
      theme,
      customerColorConfig,
      themeColorConfig,
      cssVariables,
    });
  }, [theme, customerColorConfig, themeColorConfig, cssVariables]);

  const ws = useWS();
  const [chartingLibrarySciprtReady, setChartingLibrarySciprtReady] =
    useState<boolean>(false);
  const [feedRetrying, setFeedRetrying] = useState(false);
  const [scriptRetrying, setScriptRetrying] = useState(false);
  const [loadingSlowly, setLoadingSlowly] = useState(false);

  useEffect(() => {
    setFeedRetrying(false);
    setScriptRetrying(false);
    setLoadingSlowly(false);
  }, [symbol, interval, tradingViewScriptSrc]);

  useEffect(() => {
    if (!feedRetrying && !scriptRetrying) {
      setLoadingSlowly(false);
      return;
    }
    const timer = setTimeout(() => setLoadingSlowly(true), 3000);
    return () => clearTimeout(timer);
  }, [feedRetrying, scriptRetrying]);

  const closePositionConfirmCallback = (data: any) => {
    const symbolInfo = symbolsInfo[symbol!];
    if (!symbolInfo) {
      return;
    }
    const side = new Decimal(data.balance).greaterThan(0)
      ? OrderSide.SELL
      : OrderSide.BUY;
    const order: any = {
      //   order_price: undefined,
      order_quantity: new Decimal(data.balance).abs().toNumber(),
      symbol: symbol,
      order_type: OrderType.MARKET,
      side,
      reduce_only: true,
      margin_mode:
        data.marginMode ?? data.margin_mode ?? marginMode ?? MarginMode.CROSS,
    };
    setSide(side);
    modal.show("MarketCloseConfirmID", {
      base: symbolInfo("base"),
      quantity: data.balance,
      onConfirm: async () => {
        return onSubmit(order).catch((error) => {
          if (typeof error === "string") {
            toast.error(errorMessageForDisplay(error));
          } else {
            toast.error(errorMessageForDisplay(error));
          }
        });
      },
      submitting,
    });
  };

  const chartRef = useRef<HTMLDivElement>(null);
  const broker = useBroker({
    closeConfirm: closePositionConfirmCallback,
    colorConfig,
    onToast: toast,
    symbol: symbol ?? "",
    mode,
  });
  const [createRenderer, removeRenderer, renderer] = useCreateRenderer(
    symbol!,
    displayControlState,
    marginMode,
  );
  // The fallback keeps hook order stable for the optional pre-symbol render.
  const ticker = useTickerStream(symbol ?? "PAX");

  useEffect(() => {
    if (!renderer) return;
    renderer.renderMarkPrice(
      symbol ?? "",
      symbol ? ticker?.mark_price : undefined,
    );
  }, [renderer, symbol, ticker?.mark_price]);

  const onFullScreenChange = () => {
    if (fullscreen) {
      setFullscreen(false);
    } else {
      setFullscreen(true);
    }
    props.onFullScreenChange?.(!fullscreen);
  };

  const changeInterval = (newInterval: string) => {
    // a timeframe chosen in the chart's own bar; picking the current one is silent
    if (newInterval !== interval) cue("select");
    localStorage.setItem(TradingViewSDKLocalstorageKey.interval, newInterval);
    setInterval(newInterval);
    if (chart.current) chart.current.setResolution(newInterval);
    else pendingInterval.current = newInterval;
  };

  const changeLineType = (newLineType: string) => {
    if (!chart.current) {
      return;
    }
    // a chart type chosen in the chart's own bar; picking the current one is silent
    if (newLineType !== lineType) cue("mode-change");
    localStorage.setItem(TradingViewSDKLocalstorageKey.lineType, newLineType);
    setLineType(newLineType);
    chart.current?.changeLineType(Number(newLineType));
  };

  const changeDisplaySetting = (newSetting: DisplayControlSettingInterface) => {
    localStorage.setItem(
      TradingViewSDKLocalstorageKey.displayControlSetting,
      JSON.stringify(newSetting),
    );
    setDisplayControlState(newSetting);
  };

  const openChartSetting = () => {
    if (!chart.current) {
      return;
    }
    chart.current.executeActionById("chartProperties");
  };

  const openChartIndicators = () => {
    if (!chart.current) {
      return;
    }
    chart.current.executeActionById("insertIndicator");
  };

  useEffect(() => {
    if (!tradingViewScriptSrc) {
      return;
    }
    if (!chartRef.current) {
      return;
    }
    if (chartingLibrarySciprtReady) return;
    return retainTradingViewScript(
      tradingViewScriptSrc,
      chartRef.current,
      () => setChartingLibrarySciprtReady(true),
      setScriptRetrying,
    );
  }, [chartRef, chartingLibrarySciprtReady, tradingViewScriptSrc]);

  const { overrides, studiesOverrides, configHash, toolbarBg, loadingScreen, optionKey } =
    useMemo(() => {
      const defaultOverrides = getOveriides({
        theme,
        colorConfig,
        isMobile,
      });

      const overrides = { ...defaultOverrides.overrides, ...customerOverrides };
      const studiesOverrides = {
        ...defaultOverrides.studiesOverrides,
        ...customerStudiesOverrides,
      };

      const configHash = getOverridesConfigHash(
        theme,
        overrides,
        studiesOverrides,
      );

      const toolbarBg = colorConfig.chartBG;

      const loadingScreen =
        customerLoadingScreen ??
        ({
          backgroundColor: colorConfig.chartBG,
          foregroundColor: cssVariables.primary,
        } as LoadingScreenOptions);

      return {
        overrides,
        studiesOverrides,
        optionKey: [
          optionValues(overrides),
          optionValues(studiesOverrides),
          optionValues(loadingScreen),
        ].join("|"),
        configHash,
        toolbarBg,
        loadingScreen,
      };
    }, [
      theme,
      colorConfig,
      isMobile,
      customerOverrides,
      customerStudiesOverrides,
      customerLoadingScreen,
      cssVariables.primary,
    ]);

  useEffect(() => {
    if (!symbol) {
      return;
    }
    if (!chartingLibrarySciprtReady || !tradingViewScriptSrc) {
      return;
    }

    if (chartRef.current) {
      // options example: https://www.tradingview.com/widget-docs/widgets/charts/advanced-chart/
      // ChartingLibraryWidgetOptions
      const options: any = {
        // fullscreen: fullscreen ?? false,
        fullscreen: false,
        autosize: true,
        symbol: withExchangePrefix(symbol!),
        locale: typeof locale === "function" ? locale(localeCode) : locale,
        direction,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        container: chartRef.current,
        libraryPath: libraryPath,
        customCssUrl: tradingViewCustomCssUrl,
        interval: interval ?? "1",
        theme,
        loadingScreen,
        toolbarBg,
        overrides,
        studiesOverrides,
        datafeed: new Datafeed(apiBaseUrl!, ws, {
          getSymbolCreatedTime,
          onRetrying: setFeedRetrying,
        }),
        contextMenu: {
          items_processor: async (defaultItems: any) => {
            return defaultItems;
          },
        },
        // todo broker effect sell/buy
        getBroker: (instance: any, host: any) => {
          console.log("-- broker_factory");
          brokerHostHandler(instance, host);
          return getBrokerAdapter(host, broker);
        },
        customIndicatorsGetter,
      };

      const chartProps: WidgetProps = {
        options,
        chartKey: getChartLocalStorageKey(`${configHash}`, isMobile),
        mode,
        onClick: () => {},
        enabled_features,
        disabled_features,
      };

      chart.current = new Widget(chartProps);
      if (pendingInterval.current) {
        chart.current.setResolution(pendingInterval.current);
        pendingInterval.current = undefined;
      }
    }

    return () => {
      chart.current?.remove();
      chart.current = null;
      setReadyWidget(null);
    };
  }, [
    isMobile,
    mode,
    chart,
    chartRef,
    chartingLibrarySciprtReady,
    tradingViewScriptSrc,
    locale,
    localeCode,
    theme,
    optionKey,
    configHash,
    toolbarBg,
    customIndicatorsGetter,
    direction,
    getSymbolCreatedTime,
    setFeedRetrying,
  ]);

  useEffect(() => {
    ws.on(
      "status:change",
      (message: any) => {
        if (!message.isPrivate && message.isReconnect) {
          if (
            typeof (window as any).onResetCacheNeededCallback === "function"
          ) {
            (window as any).onResetCacheNeededCallback();
            if (chart.current?.instance) {
              chart.current?.instance.activeChart()?.resetData();
            }
          }
        }
      },
      "tradingview",
    );
  }, [ws]);

  useEffect(() => {
    if (chart.current && chart.current?.instance) {
      chart.current?.instance?.onChartReady(() => {
        setReadyWidget(chart.current?.instance ?? null);
      });
    }
    return () => {
      removeRenderer();
    };
  }, [chart.current]);

  useEffect(() => {
    if (!readyWidget) return;
    createRenderer(readyWidget, undefined, broker, chartRef.current!);
    return () => removeRenderer();
  }, [readyWidget, broker]);

  useEffect(() => {
    if (!symbol || !chart.current) {
      return;
    }
    chart.current?.setSymbol(symbol);
    const service = new WebsocketService(ws as WS);
    service.subscribeSymbol(symbol);
    return () => {
      service.unsubscribeKline(symbol);
    };
  }, [symbol]);

  return {
    tradingViewScriptSrc,
    chartRef,
    changeDisplaySetting,
    displayControlState,
    interval,
    changeInterval,
    lineType,
    changeLineType,
    openChartSetting,
    openChartIndicators,
    symbol,
    onFullScreenChange,
    classNames,
    direction,
    fullscreen,
    readyWidget,
    loadingSlowly,
  };
}
