import { withoutExchangePrefix } from "../../utils/chart.util";
import {
  ChartActionId,
  LoadingScreenOptions,
  Overrides,
  ThemeName,
  type ChartingLibraryWidgetOptions,
} from "../charting_library";
import type { Datafeed } from "../datafeed/datafeed";
import type {
  ChartMode,
  IBrokerConnectionAdapterHost,
  IBrokerTerminal,
  IBrokerWithoutRealtime,
  IChartingLibraryWidget,
  LanguageCode,
  ResolutionString,
  TradingTerminalWidgetOptions,
} from "../type";
import { ChartHack } from "./chart_hack";
import getOptions from "./option";
import {
  defaultSettings,
  getChartData,
  saveChartAdapterSetting,
  saveChartData,
} from "./persistUtils";

const debounce = (func: any, delay: any) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const debounced = (...args: any[]) => {
    timer && window.clearTimeout(timer);
    timer = setTimeout(() => {
      func(...args);
    }, delay);
  };
  debounced.cancel = () => {
    timer && window.clearTimeout(timer);
    timer = null;
  };
  return debounced;
};

declare let TradingView: any;

const DEFAULT_SETTINGS_KEY = "chartProp_default";
const DEBOUNCE_SAVE_TIME = 300;
type TradingViewDirection = "ltr" | "rtl";

/*
  The library stores its own theme defaults (pane background, grid,
  separator, scale text and candle colours) the first time a chart key is
  used, and a stored value wins over `overrides` on every later load.
  A stored value that is exactly the library's default is read as the
  theme's; any other stored value is the visitor's own choice and is kept
  as stored.
*/
const LIBRARY_GRID = ["rgba(240, 243, 250, 0.06)", "rgba(42, 46, 57, 0.06)"];
const LIBRARY_DEFAULTS: Record<string, string[]> = {
  "paneProperties.separatorColor": ["#2a2e39", "#e0e3eb"],
  "paneProperties.vertGridProperties.color": LIBRARY_GRID,
  "paneProperties.horzGridProperties.color": LIBRARY_GRID,
  "scalesProperties.textColor": ["#b2b5be", "#131722"],
  "mainSeriesProperties.candleStyle.upColor": ["#089981"],
  "mainSeriesProperties.candleStyle.downColor": ["#f23645"],
  "mainSeriesProperties.candleStyle.borderColor": ["#378658"],
  "mainSeriesProperties.candleStyle.borderUpColor": ["#089981"],
  "mainSeriesProperties.candleStyle.borderDownColor": ["#f23645"],
  "mainSeriesProperties.candleStyle.wickUpColor": ["#089981"],
  "mainSeriesProperties.candleStyle.wickDownColor": ["#f23645"],
};

const isLibraryDefaultPane = (pane: Record<string, unknown>) => {
  const color = (key: string) => String(pane[key] ?? "").toLowerCase();
  return (pane.backgroundType ?? "solid") === "gradient"
    ? color("backgroundGradientStartColor") === "#181c27" &&
        color("backgroundGradientEndColor") === "#131722"
    : color("background") === "#ffffff";
};

const withThemePane = (pane: any, overrides: Overrides) =>
  pane && overrides["paneProperties.background"] && isLibraryDefaultPane(pane)
    ? {
        ...pane,
        background: overrides["paneProperties.background"],
        backgroundType: overrides["paneProperties.backgroundType"] ?? "solid",
      }
    : pane;

const setPath = (node: any, path: string[], value: unknown): any =>
  path.length === 0
    ? value
    : { ...node, [path[0]]: setPath(node?.[path[0]], path.slice(1), value) };

// `stored` holds the keys of `overrides` that start with `prefix`
const withThemeDefaults = (
  stored: any,
  prefix: string,
  overrides: Overrides,
) => {
  if (!stored || typeof stored !== "object") {
    return stored;
  }
  let result = stored;
  if (prefix === "") {
    const pane = withThemePane(result.paneProperties, overrides);
    if (pane !== result.paneProperties) {
      result = { ...result, paneProperties: pane };
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    const defaults = LIBRARY_DEFAULTS[key];
    if (!defaults || !key.startsWith(prefix)) {
      continue;
    }
    const path = key.slice(prefix.length).split(".");
    const current = path.reduce((node: any, part) => node?.[part], result);
    if (
      typeof current === "string" &&
      defaults.includes(current.toLowerCase()) &&
      current !== value
    ) {
      result = setPath(result, path, value);
    }
  }
  return result;
};

const withThemeJson = (json: unknown, prefix: string, overrides: Overrides) => {
  if (typeof json !== "string") {
    return json;
  }
  try {
    const stored = JSON.parse(json);
    const result = withThemeDefaults(stored, prefix, overrides);
    return result === stored ? json : JSON.stringify(result);
  } catch (e) {
    console.error(e);
    return json;
  }
};

/** Remove external volume studies from previously saved chart layouts. */
export const withoutVolumeStudies = (savedData: any) => {
  if (!savedData || !Array.isArray(savedData.charts)) return savedData;
  return {
    ...savedData,
    charts: savedData.charts.map((chart: any) => ({
      ...chart,
      panes: Array.isArray(chart?.panes)
        ? chart.panes.map((pane: any) => ({
            ...pane,
            sources: Array.isArray(pane?.sources)
              ? pane.sources.filter((source: any) => {
                  if (source?.type !== "Study") return true;
                  const state = source?.state ?? {};
                  const name = String(
                    state.name ?? state.shortName ?? state.description ?? "",
                  ).toLowerCase();
                  return !name.includes("volume");
                })
              : pane?.sources,
          }))
        : chart?.panes,
    })),
  };
};

const withThemeColors = (
  adapterSetting: any,
  savedData: any,
  overrides?: Overrides,
) => {
  if (!overrides) {
    return {
      initialSettings: adapterSetting,
      initialData: withoutVolumeStudies(savedData),
    };
  }
  const series = "chartproperties.mainSeriesProperties";
  const initialSettings = adapterSetting && {
    ...adapterSetting,
    ...(adapterSetting.chartproperties !== undefined && {
      chartproperties: withThemeJson(
        adapterSetting.chartproperties,
        "",
        overrides,
      ),
    }),
    ...(adapterSetting[series] !== undefined && {
      [series]: withThemeJson(
        adapterSetting[series],
        "mainSeriesProperties.",
        overrides,
      ),
    }),
  };
  const charts = savedData?.charts;
  const initialData = Array.isArray(charts)
    ? {
        ...savedData,
        charts: charts.map((chart: any) => ({
          ...chart,
          chartProperties: withThemeDefaults(
            chart?.chartProperties,
            "",
            overrides,
          ),
          panes: Array.isArray(chart?.panes)
            ? chart.panes.map((pane: any) => ({
                ...pane,
                sources: Array.isArray(pane?.sources)
                  ? pane.sources.map((source: any) =>
                      source?.type === "MainSeries"
                        ? {
                            ...source,
                            state: withThemeDefaults(
                              source.state,
                              "mainSeriesProperties.",
                              overrides,
                            ),
                          }
                        : source,
                    )
                  : pane?.sources,
              }))
            : chart?.panes,
        })),
      }
    : savedData;
  return { initialSettings, initialData: withoutVolumeStudies(initialData) };
};

export interface WidgetOptions {
  fullscreen?: TradingTerminalWidgetOptions["fullscreen"];
  autosize?: TradingTerminalWidgetOptions["autosize"];
  symbol: TradingTerminalWidgetOptions["symbol"];
  overrides?: Overrides;
  studiesOverrides?: Overrides;
  theme?: ThemeName;
  loadingScreen?: LoadingScreenOptions;
  toolbarBg?: string;
  interval: ResolutionString;
  locale: string;
  timezone?: string;
  container: TradingTerminalWidgetOptions["container"];
  libraryPath: TradingTerminalWidgetOptions["library_path"];
  customCssUrl: TradingTerminalWidgetOptions["custom_css_url"];
  customFontFamily: TradingTerminalWidgetOptions["custom_font_family"];
  direction?: TradingViewDirection;
  datafeed: Datafeed;
  positionControlCallback: (...args: any[]) => void;
  getBroker?(
    instance: IChartingLibraryWidget,
    host: IBrokerConnectionAdapterHost,
  ): IBrokerWithoutRealtime | IBrokerTerminal;
  /** Optional custom indicators getter; passed through to TradingView widget as custom_indicators_getter. */
  customIndicatorsGetter?: ChartingLibraryWidgetOptions["custom_indicators_getter"];
}

export interface WidgetProps {
  options: WidgetOptions;
  chartKey?: string;
  mode?: ChartMode;
  onClick?: (e: any) => void;
  /** External enabled features to merge with defaults */
  enabled_features?: string[];
  /** External disabled features to merge with defaults */
  disabled_features?: string[];
}

export class Widget {
  private _instance: IChartingLibraryWidget | null = null;

  private _onClick = null;

  private _broker: any;

  private _datafeed: Datafeed | null = null;

  private _chartKey: string = DEFAULT_SETTINGS_KEY;

  private _adapterSetting: any = defaultSettings;

  private _savedData: any = null;

  private _isLoggedIn: boolean = false;

  constructor(props: WidgetProps) {
    this._create(props);
  }

  public remove() {
    this.unsubscribeClick();
    (this._datafeed as (Datafeed & { remove?: () => void }) | null)?.remove?.();
    this._broker?.remove();
    this._instance?.remove();
    this.debounceSaveChart.cancel();
    this.debounceSaveChartAdapterSetting.cancel();
  }

  public updateOverrides(overrides: Overrides) {
    if (!this.instance) {
      return;
    }
    this.instance.applyOverrides(overrides);
  }

  public setSymbol(symbol: string, interval?: number, callback?: any) {
    try {
      this._instance?.onChartReady(() => {
        let currentInterval =
          interval ?? this._instance?.symbolInterval()?.interval;
        if (!currentInterval) {
          currentInterval = 1;
        }
        this._instance?.setSymbol(symbol, currentInterval as any, callback);
      });
    } catch (e) {
      console.log("set symbol error", e);
    }
  }

  setResolution(resolution: string) {
    if (this._instance) {
      this._instance
        .activeChart()
        .setResolution(resolution as ResolutionString);
    }
  }

  public executeActionById(actionId: ChartActionId) {
    try {
      this._instance?.onChartReady(() => {
        // this._instance?.activeChart().showPropertiesDialog(this._instance.activeChart().getAllShapes()[0].id);

        this._instance?.activeChart().executeActionById(actionId);
      });
    } catch (e) {
      console.log("executeActionId error", e);
    }
  }
  public changeLineType(lineType: any) {
    try {
      this._instance?.onChartReady(() => {
        // this._instance?.activeChart().showPropertiesDialog(this._instance.activeChart().getAllShapes()[0].id);

        this._instance?.activeChart().setChartType(lineType);
      });
    } catch (e) {
      console.log("executeActionId error", e);
    }
  }

  public subscribeClick(onClick: any) {
    this._onClick = onClick;
    this._instance?.onChartReady(() => {
      (this._instance as any)?._iFrame.contentDocument?.addEventListener(
        "click",
        this._onClick,
      );
    });
  }

  public unsubscribeClick() {
    (this._instance as any)?._iFrame.contentDocument?.removeEventListener(
      "click",
      this._onClick,
    );
  }

  get instance() {
    return this._instance;
  }

  private chartHack() {
    this._instance?.onChartReady(() => {
      const iframeDocument = (this._instance as any)._iFrame.contentWindow
        .document;
      new ChartHack({ iframeDocument }).defaultHack();
    });
  }

  private debounceSaveChart = debounce(() => {
    try {
      this._instance?.save((chartProps) => {
        if (!Object.is(this._savedData, chartProps)) {
          this._savedData = chartProps;
          saveChartData(
            this._chartKey,
            JSON.stringify(chartProps),
            this._isLoggedIn,
          );
        }
      });
    } catch (e) {
      console.log("e", e);
    }
  }, DEBOUNCE_SAVE_TIME * 2);

  private debounceSaveChartAdapterSetting = debounce(() => {
    saveChartAdapterSetting(
      this._chartKey,
      JSON.stringify(this._adapterSetting),
      this._isLoggedIn,
    );
  }, DEBOUNCE_SAVE_TIME);

  private subscribeAutoSave() {
    this._instance?.onChartReady(() => {
      this._instance?.subscribe("onAutoSaveNeeded", () => {
        this.debounceSaveChart();
      });

      this._instance
        ?.activeChart()
        .onVisibleRangeChanged()
        .subscribe(null, () => {
          // onAutoSaveNeeded won't be triggered in the new version won't be trigger while time scale changes
          this.debounceSaveChart();
        });
    });
  }

  private async _create({
    options,
    chartKey,
    mode,
    onClick,
    enabled_features,
    disabled_features,
  }: WidgetProps) {
    const getBroker = options.getBroker;

    const widgetOptions: TradingTerminalWidgetOptions & {
      direction?: TradingViewDirection;
    } = {
      fullscreen: options.fullscreen ?? true,
      autosize: options.autosize ?? false,
      timezone: options.timezone as TradingTerminalWidgetOptions["timezone"],
      symbol: options.symbol,
      library_path: options.libraryPath,
      interval: options.interval ?? "1",
      custom_css_url: options.customCssUrl,
      custom_font_family: options.customFontFamily,
      datafeed:
        options.datafeed as unknown as ChartingLibraryWidgetOptions["datafeed"],
      studies_overrides: options.studiesOverrides,
      locale: options.locale as LanguageCode,
      direction: options.direction,
      theme: options.theme,
      loading_screen: options.loadingScreen,
      toolbar_bg: options.toolbarBg,
      overrides: options.overrides,
      container: options.container,
      favorites: {
        intervals: [
          "1",
          "3",
          "5",
          "15",
          "30",
          "60",
          "240",
          "1d",
          "1W",
          "1M",
        ] as ResolutionString[],
        chartTypes: ["Area", "Line"],
      },
      broker_factory: getBroker
        ? (host) => {
            if (this._broker) {
              this._broker.remove();
            }
            this._broker = getBroker(
              this._instance as IChartingLibraryWidget,
              host,
            );
            return this._broker;
          }
        : undefined,
      custom_indicators_getter: options.customIndicatorsGetter,
    };

    this._datafeed = options.datafeed;

    if (chartKey) {
      this._chartKey = chartKey;
    }

    // Get data from remote first. fallback to localstorage if no data on the server yet
    const { savedData, adapterSetting } = await getChartData(
      this._chartKey,
      this._isLoggedIn,
    );

    // @ts-ignore
    this._adapterSetting = adapterSetting;
    this._savedData = savedData;
    const { initialSettings, initialData } = withThemeColors(
      adapterSetting,
      savedData,
      options.overrides,
    );
    // Pass external enabled_features and disabled_features to getOptions for merging.
    // Explicitly pass custom_indicators_getter so it is never dropped when merging options.
    const mergedOptions = getOptions(
      widgetOptions,
      mode,
      enabled_features,
      disabled_features,
    );

    this._instance = new TradingView.widget({
      ...mergedOptions,
      ...(options.customIndicatorsGetter != null && {
        custom_indicators_getter: options.customIndicatorsGetter,
      }),
      interval:
        adapterSetting["chart.lastUsedTimeBasedResolution"] ??
        widgetOptions.interval,
      saved_data: initialData,
      settings_adapter: {
        initialSettings,
        setValue: (key: string, value: any) => {
          this._adapterSetting = { ...this._adapterSetting, [key]: value };
          this.debounceSaveChartAdapterSetting();
        },
        removeValue: () => {},
      },
    });

    this._instance!.onChartReady(() => {
      // console.log('-- options symbol', options.symbol, this._instance?.activeChart().symbol());
      if (
        options.symbol &&
        this._instance?.activeChart().symbol() !==
          withoutExchangePrefix(options!.symbol as string)
      ) {
        this.setSymbol(options.symbol as string);
      }
    });
    this.subscribeAutoSave();
    this.subscribeClick(onClick);
    this.chartHack();
  }
}
