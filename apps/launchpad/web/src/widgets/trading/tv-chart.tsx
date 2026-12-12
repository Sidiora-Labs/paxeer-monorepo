'use client';

import { displayCoinText } from '@/utils/coin-text';
import { launchpadChartRoles } from '@/app/presentation-tokens';
import { surfaceColor } from '@/core/app-foundation/surface-color';
import { getColorScheme } from '@/core/app-foundation/color-mode';
import { useColorMode } from '@/core/app-foundation/use-color-mode';
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  ChartingLibraryWidgetConstructor,
  ChartingLibraryWidgetOptions,
  IBasicDataFeed,
  IChartingLibraryWidget,
  ResolutionString,
  TimeFrameItem,
} from '../../../public/charting_library/charting_library';
import { CandlestickChart } from 'lucide-react';
import { Button, EmptyState, ErrorState, StateNotice, UnavailableState } from '@/ui/primitives';
import { transientRetryBudgetMs } from '@/core/transient-retry';
import { initialsOf } from '@/ui/primitives/avatar';
import { reportUserFacingError } from '@/core/user-facing-error';
import { usePoolDetailListings } from '@/core/market/pool-listings';
import { formatSpotPrice } from '@/core/market/pool-stats-display';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { useMarketTrades } from '@/page-modules/token/market-session-context';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { shortAddress, formatCompactUsd, formatTokenAmount, formatUsdl } from '@/utils/format';
import { ChartToolbar, type ChartMarkerActor } from '@/widgets/coin/chart-toolbar';
import { ChartSplit } from '@/widgets/coin/chart-split';
import {
  CHART_DEFAULT_HEIGHT,
  CHART_MAX_HEIGHT,
  CHART_MIN_HEIGHT,
  clampChartHeight,
  isChartInterval,
  useChartSettings,
  type ChartInterval,
} from '@/widgets/coin/use-chart-settings';
import { browserStreamTransportV2 } from '@kindle/sdk';
import { useMarketClient } from '@/core/market/client';
import {
  createReplayUdfDatafeed,
  canonicalCandleToDisplayBar,
  candleStats,
  chartStartingReference,
  displayRatio,
  withChartQuote,
  continuousBar,
  registerChartReplayTransport,
  type CanonicalSupply,
  type ChartMode,
  type ChartFreshness,
  type ChartAccessibleView,
  type ChartMarkPalette,
  type ChartMarkPresentation,
  type ChartMarketSource,
  type ChartOpening,
  type ValuationState,
  resolutionToSeconds,
  resolutionToWsTimeframe,
  VALUATION_HISTORY_OPERATION,
} from './udf-datafeed';

export interface TvChartProps {
  poolAddress: string;
  symbol?: string;
  market?: ChartMarketSource;
  onReconnect?: () => void;
  initialChart?: ChartOpening['cache']['initial'];
  /** Controlled chart height; when omitted the persisted height from chart settings is used. */
  height?: number;
  onHeightChange?: (height: number) => void;
  /** The pool's envelope answered quality `stale` (the canonical source is behind); the toolbar then reads "Data as of". */
  stale?: boolean;
  /** The chain time that stale envelope stands at (the pool snapshot watermark's observedAt). */
  staleSourceTime?: string | null;
}

declare global {
  interface Window {
    TradingView?: any;
  }
}

/** Delegate the chart frame's lifecycle permission before its first navigation. */
function prepareChartFrames(container: HTMLElement): () => void {
  const html = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (!html?.get || !html.set)
    throw new Error('Chart container requires the HTML element accessors');
  const read = html.get;
  const write = html.set;
  Object.defineProperty(container, 'innerHTML', {
    configurable: true,
    get: () => read.call(container),
    set: (markup: string) => {
      const template = document.createElement('template');
      template.innerHTML = markup;
      for (const frame of template.content.querySelectorAll('iframe')) {
        frame.allow = 'unload';
        frame.tabIndex = -1;
      }
      write.call(container, template.innerHTML);
    },
  });
  return () => {
    Reflect.deleteProperty(container, 'innerHTML');
  };
}

const OPENING_BARS = 80;
const TV_LIB_URL = '/charting_library/charting_library.standalone.js';
const TV_LIB_PATH = '/charting_library/';

const TIME_FRAMES: TimeFrameItem[] = [
  { text: '1d', resolution: '5' as ResolutionString, description: '1 day', title: '1D' },
  { text: '5d', resolution: '60' as ResolutionString, description: '5 days', title: '5D' },
  { text: '1m', resolution: '240' as ResolutionString, description: '1 month', title: '1M' },
  { text: '3m', resolution: '1D' as ResolutionString, description: '3 months', title: '3M' },
  { text: '1y', resolution: '1W' as ResolutionString, description: '1 year', title: '1Y' },
];

/**
 * Wall time the canvas waits for the datafeed's first history answer before the library's
 * spinner is replaced by an unavailable chip. The history read is a plain fetch with no
 * deadline of its own; the longest the app keeps any read in its loading state while a
 * server-advised transient failure (retryable 503 / 429) is being retried is
 * transientRetryBudgetMs (15 s), so a read still silent after that budget is not a recovery
 * in progress. A late answer still clears the chip.
 */
export const CHART_ANSWER_BUDGET_MS = transientRetryBudgetMs;

/** Request the chart's first history read targets, kept as developer detail on the chip. */
const CANDLE_HISTORY_OPERATION = 'GET /v2/pools/{poolAddress}/candles';

type FeedAnswer = 'waiting' | 'answered' | 'stalled';

const initialFreshness: ChartFreshness = {
  sourceObservedAt: null,
  lastReceivedAt: null,
  lastSourceHeight: null,
  connectionStatus: 'connecting',
  lagReason: null,
};
const initialView: ChartAccessibleView = {
  rows: [],
  markers: [],
  annotationState: 'unavailable',
  annotationReason: 'Confirmed fill annotations have not loaded',
};
const subscribeWithoutMarket = () => () => {};
const noMarketTrades = () => false;

/** The chart's roles, read from the page's tokens (see `--sl-chart-*` in tokens.css). */
export type ChartPalette = Partial<
  Record<
    | 'surface'
    | 'hairline'
    | 'grid'
    | 'scaleText'
    | 'legendText'
    | 'crosshair'
    | 'label'
    | 'barText'
    | 'barTextActive'
    | 'barChosen'
    | 'barHover'
    | 'focus'
    | 'up'
    | 'down'
    | 'accent'
    | 'onAccent',
    string
  >
> & { scaleSize?: number; fontFamily?: string };

/** No line: grid columns and scale edges are switched off by painting them clear. */
export const CHART_CLEAR = 'rgba(0, 0, 0, 0)';

/** The library's own chrome (bottom bar, legend, font); served from `public/` at the site root. */
export const CHART_CHROME_STYLESHEET = '/chart-chrome.css';

/** Studies a chart must never open with: the library's volume default and anything saved before. */
const NO_DEFAULT_STUDIES = [
  'create_volume_indicator_by_default',
  'create_volume_indicator_by_default_once',
  'volume_force_overlay',
  'use_localstorage_for_settings',
  'save_chart_properties_to_local_storage',
  'study_templates',
] as const;

/** A resolved colour at a given strength, as the `rgba()` the library reads. */
export function chartColorAt(color: string | undefined, strength: number): string | undefined {
  if (!color) return undefined;
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/.exec(color);
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(color);
  const channels = srgb
    ? srgb.slice(1, 4).map((value) => Math.round(Number(value) * 255))
    : rgb
      ? rgb.slice(1, 4).map((value) => Math.round(Number(value)))
      : null;
  if (!channels) return color;
  const alphaText = (srgb ?? rgb)![4];
  const alpha =
    alphaText === undefined
      ? 1
      : alphaText.endsWith('%')
        ? Number(alphaText.slice(0, -1)) / 100
        : Number(alphaText);
  const value = Math.round(alpha * strength * 1000) / 1000;
  return `rgba(${channels.join(', ')}, ${value})`;
}

function rootValue(name: `--sl-${string}`): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** The library renders inside its own iframe, so the role tokens are read from the host document (at mount and on a scheme change) and handed over as values. */
export function readChartPalette(): ChartPalette {
  if (typeof document === 'undefined') return {};
  const token = surfaceColor;
  const strength = Number.parseFloat(rootValue('--sl-chart-grid-strength'));
  const scaleSize = Number.parseFloat(rootValue('--sl-chart-scale-size'));
  const siteFont = rootValue('--sl-font-sans');
  const hairline = token('--sl-chart-hairline');
  return {
    surface: token('--sl-chart-surface'),
    hairline,
    grid: chartColorAt(hairline, Number.isFinite(strength) ? strength : 1),
    scaleText: token('--sl-chart-scale-text'),
    legendText: token('--sl-chart-legend-text'),
    crosshair: token('--sl-chart-crosshair'),
    label: token('--sl-chart-label'),
    barText: token('--sl-chart-bar-text'),
    barTextActive: token('--sl-chart-bar-text-active'),
    barChosen: token('--sl-chart-bar-chosen'),
    barHover: token('--sl-chart-bar-hover'),
    focus: token('--sl-chart-focus'),
    up: token('--sl-candle-up'),
    down: token('--sl-candle-down'),
    accent: token('--sl-accent'),
    onAccent: token('--sl-on-accent'),
    scaleSize: Number.isFinite(scaleSize) ? scaleSize : undefined,
    // The site's family is loaded under a generated name the chart's own document does not have;
    // the chart stylesheet declares the family by its own name in front of the site's stack.
    fontFamily: !siteFont ? undefined : /^['"]?Manrope['"]?\s*,/.test(siteFont) ? siteFont : `Manrope, ${siteFont}`,
  };
}

/** Chart properties: one surface, a quiet grid, candles in the Change roles, no volume anywhere. */
export function widgetOverrides(palette: ChartPalette): ChartingLibraryWidgetOptions['overrides'] {
  const overrides: Record<string, string | number | boolean> = {
    'paneProperties.backgroundType': 'solid',
    'paneProperties.vertGridProperties.color': CHART_CLEAR,
    'mainSeriesProperties.statusViewStyle.symbolTextSource': 'ticker',
    'paneProperties.legendProperties.showSeriesOHLC': true,
    'paneProperties.legendProperties.showBarChange': true,
    'paneProperties.legendProperties.showVolume': false,
    'paneProperties.legendProperties.showBackground': false,
    'paneProperties.crossHairProperties.style': 2,
    'paneProperties.crossHairProperties.width': 1,
    'scalesProperties.lineColor': CHART_CLEAR,
    // The line between the price pane and the time scale is the pane separator.
    'paneProperties.separatorColor': CHART_CLEAR,
    'mainSeriesProperties.style': 1,
    'mainSeriesProperties.candleStyle.drawWick': true,
    'mainSeriesProperties.candleStyle.drawBorder': true,
    'mainSeriesProperties.candleStyle.barColorsOnPrevClose': false,
    'mainSeriesProperties.showPriceLine': true,
    'mainSeriesProperties.priceLineWidth': 1,
    // Empty: the last-price line and its label take the last candle's colour.
    'mainSeriesProperties.priceLineColor': '',
  };
  if (palette.surface) {
    overrides['paneProperties.background'] = palette.surface;
    overrides['scalesProperties.backgroundColor'] = palette.surface;
  }
  if (palette.grid) overrides['paneProperties.horzGridProperties.color'] = palette.grid;
  if (palette.crosshair) overrides['paneProperties.crossHairProperties.color'] = palette.crosshair;
  if (palette.label) {
    overrides['scalesProperties.crosshairLabelBgColorDark'] = palette.label;
    overrides['scalesProperties.crosshairLabelBgColorLight'] = palette.label;
  }
  if (palette.scaleText) overrides['scalesProperties.textColor'] = palette.scaleText;
  if (palette.scaleSize) overrides['scalesProperties.fontSize'] = palette.scaleSize;
  if (palette.up) {
    overrides['mainSeriesProperties.candleStyle.upColor'] = palette.up;
    overrides['mainSeriesProperties.candleStyle.wickUpColor'] = palette.up;
    overrides['mainSeriesProperties.candleStyle.borderUpColor'] = palette.up;
  }
  if (palette.down) {
    overrides['mainSeriesProperties.candleStyle.downColor'] = palette.down;
    overrides['mainSeriesProperties.candleStyle.wickDownColor'] = palette.down;
    overrides['mainSeriesProperties.candleStyle.borderDownColor'] = palette.down;
  }
  return overrides as ChartingLibraryWidgetOptions['overrides'];
}

/** No study is created by the chart; a study the person adds later keeps the library's defaults except the volume average. */
export function studiesOverrides(_palette: ChartPalette): ChartingLibraryWidgetOptions['studies_overrides'] {
  return { 'volume.show ma': false };
}

/** Custom properties of the chart's own document: the library's colour roles and the roles the chart stylesheet reads. */
export function chartCssProperties(palette: ChartPalette): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const [property, role] of Object.entries(launchpadChartRoles)) {
    const color = surfaceColor(role);
    if (color) properties[property] = color;
  }
  const roles: Record<string, string | undefined> = {
    '--tv-color-pane-background': palette.surface,
    '--tv-color-platform-background': palette.surface,
    '--tv-color-toolbar-divider-background': palette.surface,
    '--tv-color-toolbar-button-text': palette.barText,
    '--tv-color-toolbar-button-text-hover': palette.barTextActive,
    '--tv-color-toolbar-button-text-active': palette.barTextActive,
    '--tv-color-toolbar-button-text-active-hover': palette.barTextActive,
    '--tv-color-toolbar-button-text-clicked': palette.barTextActive,
    '--tv-color-toolbar-button-background-hover': palette.barHover,
    '--tv-color-toolbar-button-background-secondary-hover': palette.barHover,
    '--tv-color-toolbar-button-background-clicked': palette.barChosen,
    '--tv-color-toolbar-toggle-button-background-active': palette.barChosen,
    '--tv-color-toolbar-toggle-button-background-active-hover': palette.barChosen,
    '--sl-chart-surface': palette.surface,
    '--sl-chart-hairline': palette.hairline,
    '--sl-chart-legend-text': palette.legendText,
    '--sl-chart-bar-text': palette.barText,
    '--sl-chart-bar-text-active': palette.barTextActive,
    '--sl-chart-bar-chosen': palette.barChosen,
    '--sl-chart-bar-hover': palette.barHover,
    '--sl-chart-focus': palette.focus,
    '--sl-chart-accent': palette.accent,
    '--sl-chart-on-accent': palette.onAccent,
  };
  for (const [property, color] of Object.entries(roles)) if (color) properties[property] = color;
  return properties;
}

/**
 * The library's geometry around the price pane, measured on the library in the chart card: the bar
 * under the chart and the time scale take 69 px of the chart's height; the legend's text starts
 * 7 px below the pane's top and a line is 19 px; below about 800 px of width the close, the change
 * and the percentage wrap onto a second line; the last-price label is a 20 px pill on the close.
 */
const CHART_CHROME_PX = 69;
const LEGEND_TOP_PX = 7;
const LEGEND_LINE_PX = 19;
const LEGEND_ONE_LINE_MIN_WIDTH = 800;
const LAST_PRICE_LABEL_HALF_PX = 10;
const LEGEND_GAP_PX = 4;
/** Room under the lowest candle: clear of the time scale and of the library's logo, which sits
 *  in the pane's lower left corner from 13 to 46 px above the time scale. */
const CHART_BOTTOM_CLEARANCE_PX = 50;

/** The price pane's auto-scale margins, in percent of the pane's height. */
export interface ChartPaneMargins {
  top: number;
  bottom: number;
}

/**
 * Pane margins (the library's `paneProperties.topMargin` / `bottomMargin`) that keep the highest
 * candle and the last-price label below the legend's last line at every width, and the lowest
 * candle clear of the time scale. A width that is not known yet counts as narrow (two lines).
 */
export function chartPaneMargins(paneHeight: number, width: number): ChartPaneMargins {
  const lines = width >= LEGEND_ONE_LINE_MIN_WIDTH ? 1 : 2;
  const top = LEGEND_TOP_PX + lines * LEGEND_LINE_PX + LEGEND_GAP_PX + LAST_PRICE_LABEL_HALF_PX;
  const pane = Math.max(paneHeight, 1);
  return {
    top: Math.min(Math.ceil((top / pane) * 100), 40),
    bottom: Math.min(Math.ceil((CHART_BOTTOM_CLEARANCE_PX / pane) * 100), 20),
  };
}

/** The pane's height the library will draw at a given chart height, before it reports its own. */
export function estimatedPaneHeight(chartHeight: number): number {
  return clampChartHeight(chartHeight) - CHART_CHROME_PX;
}

function paneMarginOverrides(margins: ChartPaneMargins): Record<string, number> {
  return {
    'paneProperties.topMargin': margins.top,
    'paneProperties.bottomMargin': margins.bottom,
  };
}

/** Below this many loaded bars a series opens at a readable width instead of the library's thin default. */
export const SPARSE_SERIES_BARS = 40;
/** Bar width (px) and right offset (bars) a sparse series opens with. */
export const SPARSE_BAR_SPACING = 12;
export const SPARSE_RIGHT_OFFSET = 3;

/** Every look-related option handed to the library's widget. */
export function chartWidgetLook(palette: ChartPalette, margins?: ChartPaneMargins) {
  return {
    custom_font_family: palette.fontFamily,
    custom_css_url: CHART_CHROME_STYLESHEET,
    toolbar_bg: palette.surface,
    loading_screen: { backgroundColor: palette.surface, foregroundColor: palette.accent },
    overrides: {
      ...widgetOverrides(palette),
      ...(margins ? paneMarginOverrides(margins) : {}),
    } as ChartingLibraryWidgetOptions['overrides'],
    studies_overrides: studiesOverrides(palette),
    disabled_features: [
      'header_widget',
      'header_symbol_search',
      'symbol_search_hot_key',
      'header_compare',
      'header_indicators',
      'header_screenshot',
      'header_undo_redo',
      'display_market_status',
      // The floating zoom, scroll and reset-view buttons over the price pane: not part of the card.
      // Pinch, wheel and drag still zoom and scroll; a double click or double tap on the time scale
      // restores the default view, and the ranges in the bar under the chart set a view of their own.
      'control_bar',
      ...NO_DEFAULT_STUDIES,
    ],
    enabled_features: [
      'iframe_loading_same_origin',
      'move_logo_to_main_pane',
      'hide_left_toolbar_by_default',
      'timeframes_toolbar',
      'go_to_date',
      'timezone_menu',
      'two_character_bar_marks_labels',
    ],
  } satisfies Partial<ChartingLibraryWidgetOptions>;
}

/** Paint the chart's own document with the page's roles. */
function applyChartCss(widget: IChartingLibraryWidget, palette: ChartPalette) {
  for (const [property, color] of Object.entries(chartCssProperties(palette)))
    widget.setCSSCustomProperty(property, color);
}

/** Stable key so a refetched token record with the same supply does not rebuild the widget. */
function verifiedSupplyKey(
  token: {
    supplyQuality: string;
    totalSupplyRaw: string | null;
    decimalsQuality: string;
    decimals: number | null;
  } | null
): string | null {
  if (
    !token ||
    token.supplyQuality !== 'verified' ||
    token.totalSupplyRaw === null ||
    token.decimalsQuality !== 'verified' ||
    token.decimals === null
  )
    return null;
  return `${token.totalSupplyRaw}:${token.decimals}`;
}

export default function TvChart({
  poolAddress,
  symbol,
  market,
  onReconnect,
  initialChart,
  height: heightProp,
  onHeightChange,
  stale = false,
  staleSourceTime = null,
}: TvChartProps) {
  const noTradesYet = useSyncExternalStore(
    market?.subscribe ?? subscribeWithoutMarket,
    () => market?.getSnapshot().noTradesYet ?? false,
    noMarketTrades
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const symbolRef = useRef(symbol);
  const widgetRef = useRef<IChartingLibraryWidget | null>(null);
  const chartReadyRef = useRef(false);
  const datafeedRef = useRef<ReturnType<typeof createReplayUdfDatafeed> | null>(null);
  const retryRef = useRef<(() => void) | null>(null);
  const viewportRef = useRef<{ pool: string; from: number; to: number } | null>(null);
  const markerDigestRef = useRef('');
  const intervalRef = useRef<ChartInterval>('5');
  const accessibleIntervalRef = useRef<ChartInterval | null>(null);
  const valuationContextRef = useRef('');
  const presentationRef = useRef<ChartMarkPresentation>({ enabled: true });
  const heightRef = useRef<number>(CHART_DEFAULT_HEIGHT);
  /** A series still to be opened by the sparse rule: the first paint and every interval change. */
  const sparsePendingRef = useRef(false);

  const { scheme } = useColorMode();

  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryGeneration, setRetryGeneration] = useState(0);
  const [accessibleGeneration, setAccessibleGeneration] = useState(0);
  const [freshness, setFreshness] = useState<ChartFreshness>(initialFreshness);
  const [view, setView] = useState<ChartAccessibleView>(initialView);
  const [valuation, setValuation] = useState<ValuationState | null>(null);
  const [tableOpen, setTableOpen] = useState<boolean | null>(null);
  const [answer, setAnswer] = useState<FeedAnswer>('waiting');
  const [painted, setPainted] = useState<string | null>(null);
  const [emptyCandles, setEmptyCandles] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const opening = useMemo<ChartOpening['cache']>(() => ({
    initial: retryGeneration === 0 ? initialChart : undefined,
  }), [initialChart, retryGeneration]);

  // Live candles ride the public v2 stream core/api serves: GET /v2/snapshots on
  // the api origin, WS /v2/stream on the stream origin (market topics need no
  // ticket). Without this binding the datafeed only polls /v2/pools/{p}/candles.
  const marketClient = useMarketClient();
  useEffect(() => {
    // The SDK refuses a non-HTTPS page origin for a production client; the
    // chart then stays on its HTTP polling path.
    const transport = (() => {
      try {
        return browserStreamTransportV2(
          marketClient,
          { applicationOrigin: window.location.origin, snapshotPath: '/v2/snapshots' },
          false
        );
      } catch {
        return null;
      }
    })();
    if (!transport) return;
    const authorization = new AbortController();
    const release = registerChartReplayTransport({ transport, signal: authorization.signal });
    return () => {
      release();
      authorization.abort();
    };
  }, [marketClient]);

  const { settings, update } = useChartSettings();
  const interval = settings.interval;
  intervalRef.current = interval;
  const height = heightProp ?? settings.height;
  heightRef.current = height;

  const snapshot = usePoolSnapshot(poolAddress);
  const token = snapshot.data?.token ?? null;
  symbolRef.current = displayCoinText(
    symbol ?? token?.symbol,
    snapshot.data?.pool.tokenAddress ?? poolAddress
  );
  const supplyKey = verifiedSupplyKey(token);
  const verifiedSupply = useMemo<CanonicalSupply | undefined>(() => {
    if (supplyKey === null) return undefined;
    const separator = supplyKey.lastIndexOf(':');
    return { raw: supplyKey.slice(0, separator), decimals: Number(supplyKey.slice(separator + 1)) };
  }, [supplyKey]);
  const mcapDisabledReason = snapshot.isPending
    ? 'Loading...'
    : snapshot.isError
      ? "Market cap chart can't load right now"
      : !token
        ? 'Market cap chart is not available for this coin yet'
        : verifiedSupply
          ? null
          : 'Market cap chart is not available for this coin yet';
  const mode: ChartMode = settings.mode === 'mcap' && verifiedSupply ? 'mcap' : 'price';
  const feedSupply = mode === 'mcap' ? verifiedSupply : undefined;
  const paintReady = painted === `${poolAddress}:${mode}:${interval}:${retryGeneration}`;

  const actorKey = [...new Set(view.markers.map((marker) => marker.actor.toLowerCase()))]
    .sort()
    .join(',');
  const actors = useMemo(() => (actorKey ? actorKey.split(',') : []), [actorKey]);
  const { identities } = useWalletIdentities(settings.markers ? actors : []);
  const markerActors = useMemo<ChartMarkerActor[]>(
    () =>
      actors.map((wallet) => {
        const identity = identities[wallet];
        return {
          wallet,
          name: identity?.displayName ?? shortAddress(wallet),
          avatarUrl: identity?.avatarUrl ?? null,
        };
      }),
    [actors, identities]
  );

  const setHeight = useCallback(
    (next: number) => {
      update({ height: next });
      onHeightChange?.(next);
    },
    [update, onHeightChange]
  );
  const setIntervalValue = useCallback(
    (next: ChartInterval) => {
      if (next !== intervalRef.current) {
        // The widget may still report its previous resolution while a change
        // is pending. Restart that in-flight feed so it cannot win the race.
        if (!paintReady || !chartReadyRef.current) setRetryGeneration((value) => value + 1);
        setAnswer('waiting');
        setEmptyCandles(false);
        setHistoryFailed(false);
      }
      update({ interval: next });
    },
    [paintReady, update]
  );

  useEffect(() => {
    if (window.TradingView) {
      setLoaded(true);
      return;
    }
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const maxAttempts = 3;
    let currentScript: HTMLScriptElement | null = null;
    function tryLoad() {
      if (!active) return;
      attempts++;
      if (currentScript?.parentNode) currentScript.parentNode.removeChild(currentScript);
      const script = document.createElement('script');
      script.src = TV_LIB_URL;
      script.async = true;
      script.onload = () => {
        if (active) {
          if (window.TradingView) setLoaded(true);
          else setError("Chart can't load right now");
        }
      };
      script.onerror = () => {
        if (!active) return;
        if (attempts < maxAttempts) retryTimer = setTimeout(tryLoad, 1000 * attempts);
        else setError("Chart can't load right now");
      };
      currentScript = script;
      document.head.appendChild(script);
    }
    tryLoad();
    return () => {
      active = false;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      if (currentScript) {
        currentScript.onload = null;
        currentScript.onerror = null;
      }
      if (currentScript?.parentNode) currentScript.parentNode.removeChild(currentScript);
    };
  }, [retryGeneration]);

  // Each interval gets its own deadline, even after a successful first load.
  useEffect(() => {
    if (answer !== 'waiting' && (answer !== 'answered' || paintReady || emptyCandles || historyFailed || error)) return;
    const timer = setTimeout(() => setAnswer('stalled'), CHART_ANSWER_BUDGET_MS);
    return () => clearTimeout(timer);
  }, [answer, interval, mode, retryGeneration, paintReady, emptyCandles, historyFailed, error]);

  useEffect(() => {
    if (!containerRef.current) return;

    let active = true;
    const startInterval = intervalRef.current;
    setView(initialView);
    setValuation(null);
    setFreshness(initialFreshness);
    setHistoryFailed(false);
    setAnswer('waiting');
    setEmptyCandles(false);
    const datafeed = createReplayUdfDatafeed(
      poolAddress,
      mode,
      (value) => {
        if (active) setFreshness(value);
      },
      feedSupply,
      undefined,
      (value) => {
        if (!active) return;
        setView(value);
        const digest = JSON.stringify(value.markers);
        if (digest !== markerDigestRef.current) {
          markerDigestRef.current = digest;
          if (chartReadyRef.current) widgetRef.current?.activeChart().refreshMarks();
        }
      },
      (value) => {
        if (active) setValuation(value);
      },
      (reason) => {
        if (active) {
          setError(reason);
          if (reason) setAnswer('answered');
        }
      },
      market,
      {
        cache: opening,
        status(resolution, state) {
          if (!active || resolution !== intervalRef.current) return;
          setAnswer(state === 'loading' ? 'waiting' : 'answered');
          setEmptyCandles(state === 'empty');
          setHistoryFailed(state === 'failed');
        },
      }
    );
    datafeedRef.current = datafeed;
    datafeed.setMarkPresentation(presentationRef.current);
    accessibleIntervalRef.current = null;
    const now = Math.floor(Date.now() / 1000);
    const range =
      viewportRef.current?.pool === poolAddress
        ? viewportRef.current
        : { from: Math.max(0, now - resolutionToSeconds(startInterval) * 50), to: now + 60 };
    const startAccessibleStream = () => {
      if (!active || widgetRef.current || accessibleIntervalRef.current !== null) return;
      const resolution = intervalRef.current;
      datafeed.subscribeBars({}, resolution, () => {}, 'accessible-chart');
      accessibleIntervalRef.current = resolution;
    };
    datafeed.getBars(
      {},
      startInterval,
      { from: Math.floor(range.from), to: Math.ceil(range.to), firstDataRequest: true },
      startAccessibleStream,
      () => {}
    );
    retryRef.current = datafeed.retry;
    return () => {
      active = false;

      retryRef.current = null;
      datafeedRef.current = null;
      accessibleIntervalRef.current = null;
      datafeed.dispose();
    };
  }, [poolAddress, mode, feedSupply, retryGeneration, market, opening]);

  useEffect(() => {
    datafeedRef.current?.setSnapshotStats(snapshot.data?.stats ?? null);
  }, [snapshot.data?.stats, poolAddress, mode, feedSupply, retryGeneration, market]);

  useEffect(() => {
    if (!containerRef.current) return;
    const datafeed = datafeedRef.current;
    const constructor: { widget: ChartingLibraryWidgetConstructor } | undefined =
      window.TradingView;
    if (!datafeed || !loaded || !constructor) return;
    let active = true;
    const startInterval = intervalRef.current;
    datafeed.unsubscribeBars('accessible-chart');
    accessibleIntervalRef.current = null;
    chartReadyRef.current = false;
    setPainted(null);
    setError(null);

    const container = containerRef.current;
    const restoreContainer = prepareChartFrames(container);
    let frame: HTMLIFrameElement | null = null;
    const syncFrameFocus = () => {
      container.toggleAttribute(
        'data-chart-focus',
        frame !== null &&
          document.activeElement === frame &&
          frame.contentDocument?.hasFocus() === true
      );
    };
    const leaveChart = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      container.focus();
    };
    let margins = chartPaneMargins(estimatedPaneHeight(heightRef.current), container.clientWidth);
    let resize: ResizeObserver | null = null;
    try {
      const palette = readChartPalette();
      const look = chartWidgetLook(palette, margins);
      const feed: IBasicDataFeed = datafeed;
      const widget = new constructor.widget({
        container: containerRef.current,
        datafeed: feed,
        custom_formatters: { priceFormatterFactory: () => datafeed.priceFormatter },
        symbol: symbolRef.current || poolAddress,
        interval: startInterval as ResolutionString,
        library_path: TV_LIB_PATH,
        locale: 'en',
        fullscreen: false,
        autosize: true,
        theme: getColorScheme(),
        time_frames: TIME_FRAMES,
        ...look,
        disabled_features: [...look.disabled_features],
        enabled_features: [...look.enabled_features],
      });
      widgetRef.current = widget;
      widget.onChartReady(() => {
        if (!active || widgetRef.current !== widget) return;
        chartReadyRef.current = true;
        frame = container.querySelector('iframe');
        frame?.contentWindow?.addEventListener('focus', syncFrameFocus);
        frame?.contentWindow?.addEventListener('blur', syncFrameFocus);
        frame?.contentDocument?.addEventListener('focusin', syncFrameFocus);
        frame?.contentDocument?.addEventListener('focusout', syncFrameFocus);
        frame?.contentWindow?.addEventListener('keydown', leaveChart, true);
        applyChartCss(widget, palette);
        const chart = widget.activeChart();
        // The list can finish while the iframe is still blank. Give the
        // library a paint after fitting its time scale before revealing it.
        let paintGeneration = 0;
        const reveal = () => {
          if (!active || widgetRef.current !== widget) return;
          const generation = ++paintGeneration;
          const resolution = String(chart.resolution());
          const current = () => active && generation === paintGeneration && widgetRef.current === widget && intervalRef.current === resolution;
          if (!current()) return;
          // Wait for the price-axis font and two paints at the fitted width.
          // A newly measured axis takes space from the time scale.
          const fitPreview = (previousWidth = 0, stable = 0) => {
            if (!current()) return;
            const preview = container.parentElement?.querySelector('svg[data-opening-candles]');
            const count = preview?.querySelectorAll('rect').length ?? 0;
            if (count) {
              const scale = chart.getTimeScale();
              const width = scale.width();
              if (width > 0 && width !== previousWidth) {
                const fit = width / (count + SPARSE_RIGHT_OFFSET);
                scale.setBarSpacing(count === OPENING_BARS ? fit : Math.min(fit, SPARSE_BAR_SPACING));
                scale.setRightOffset(SPARSE_RIGHT_OFFSET);
              }
              if (!width || width !== previousWidth || stable < 2) {
                requestAnimationFrame(() => fitPreview(width, width === previousWidth ? stable + 1 : 0));
                return;
              }
            }
            setPainted(`${poolAddress}:${mode}:${resolution}:${retryGeneration}`);
          };
          const fonts = frame?.contentDocument?.fonts;
          requestAnimationFrame(() => {
            if (!current()) return;
            if (fonts && container.parentElement?.querySelector('[data-opening-candles]')) {
              void fonts.ready.then(() => requestAnimationFrame(() => fitPreview()));
            } else requestAnimationFrame(() => fitPreview());
          });
        };
        chart.dataReady(reveal);
        // The legend's room follows the pane's real height and the card's width.
        const fitMargins = () => {
          if (!active || widgetRef.current !== widget) return;
          const paneHeight = chart.getPanes()[0]?.getHeight();
          const next = chartPaneMargins(
            paneHeight && paneHeight > 0 ? paneHeight : estimatedPaneHeight(heightRef.current),
            container.clientWidth
          );
          if (next.top === margins.top && next.bottom === margins.bottom) return;
          margins = next;
          widget.applyOverrides(paneMarginOverrides(next));
        };
        fitMargins();
        if (typeof ResizeObserver !== 'undefined') {
          resize = new ResizeObserver(() => requestAnimationFrame(fitMargins));
          resize.observe(container);
        }
        const viewport = viewportRef.current;
        // A restored view is the person's own; otherwise the first series opens by the sparse rule.
        sparsePendingRef.current = viewport?.pool !== poolAddress;
        const openSeries = () => {
          if (!sparsePendingRef.current || !active || widgetRef.current !== widget) return;
          sparsePendingRef.current = false;
          // exportData loads asynchronously and can lose its time scale during a
          // resolution switch. We already counted the series in getBars.
          const bars = datafeed.openingBarCount(chart.resolution());
          if (bars > 0 && bars < SPARSE_SERIES_BARS) {
            const scale = chart.getTimeScale();
            scale.setBarSpacing(SPARSE_BAR_SPACING);
            scale.setRightOffset(SPARSE_RIGHT_OFFSET);
          }
        };
        // A history load (the first, or the new interval's); live bars and later zooms never re-open it.
        chart.onDataLoaded().subscribe(null, () => {
          openSeries();
          reveal();
        });
        if (viewport?.pool !== poolAddress) chart.dataReady(openSeries);
        if (viewport?.pool === poolAddress)
          chart.dataReady(() => {
            const restore = (remaining: number, rightOffset = 0) => {
              if (!active || widgetRef.current !== widget) return;
              void chart
                .setVisibleRange(
                  { from: viewport.from, to: viewport.to + rightOffset },
                  { applyDefaultRightMargin: false }
                )
                .then(() => {
                  requestAnimationFrame(() => {
                    if (!active || widgetRef.current !== widget) return;
                    const range = chart.getVisibleRange();
                    if (
                      remaining > 0 &&
                      (Math.abs(range.from - viewport.from) > 1 ||
                        Math.abs(range.to - viewport.to) > 1)
                    )
                      restore(remaining - 1, rightOffset + viewport.to - range.to);
                  });
                })
                .catch((reason: unknown) => {
                  if (active)
                    setFreshness((value) => ({
                      ...value,
                      lagReason: reportUserFacingError(
                        reason,
                        'Chart zoom was reset',
                        'chart viewport'
                      ),
                    }));
                });
            };
            requestAnimationFrame(() => restore(2));
          });
        chart.onIntervalChanged().subscribe(null, (next) => {
          if (!active) return;
          const resolution = String(next);
          sparsePendingRef.current = true;
          if (isChartInterval(resolution) && resolution !== intervalRef.current) {
            intervalRef.current = resolution;
            update({ interval: resolution });
          }
        });
        setAccessibleGeneration((value) => value + 1);
      });
    } catch (err: unknown) {
      datafeed.subscribeBars({}, startInterval, () => {}, 'accessible-chart');
      accessibleIntervalRef.current = startInterval;
      setError(reportUserFacingError(err, "Chart can't load right now", 'chart init'));
    }

    return () => {
      active = false;
      resize?.disconnect();
      if (widgetRef.current && chartReadyRef.current && widgetRef.current.activeChart().dataReady()) {
        try {
          const current = widgetRef.current.activeChart().getVisibleRange();
          if (
            Number.isFinite(current.from) &&
            Number.isFinite(current.to) &&
            current.to > current.from
          )
            viewportRef.current = { pool: poolAddress, from: current.from, to: current.to };
        } catch {}
      }
      chartReadyRef.current = false;
      if (widgetRef.current) {
        try {
          widgetRef.current.remove();
        } catch {}
        widgetRef.current = null;
      }
      frame?.contentWindow?.removeEventListener('focus', syncFrameFocus);
      frame?.contentWindow?.removeEventListener('blur', syncFrameFocus);
      frame?.contentDocument?.removeEventListener('focusin', syncFrameFocus);
      frame?.contentDocument?.removeEventListener('focusout', syncFrameFocus);
      frame?.contentWindow?.removeEventListener('keydown', leaveChart, true);
      container.removeAttribute('data-chart-focus');
      restoreContainer();
    };
  }, [loaded, poolAddress, mode, feedSupply, retryGeneration, update, market, opening]);

  useEffect(() => {
    const widget = widgetRef.current;
    if (!widget || !chartReadyRef.current) return;
    let current = true;
    void widget
      .changeTheme(scheme)
      .then(() => {
        if (!current || widgetRef.current !== widget) return;
        const palette = readChartPalette();
        widget.applyOverrides(widgetOverrides(palette) ?? {});
        widget.applyStudiesOverrides(studiesOverrides(palette) ?? {});
        applyChartCss(widget, palette);
      })
      .catch((reason: unknown) => {
        if (current)
          setError(
            reportUserFacingError(reason, "Chart colours can't update right now", 'chart theme')
          );
      });
    return () => {
      current = false;
    };
  }, [scheme, accessibleGeneration]);

  useEffect(() => {
    const context = `${mode}:${interval}`;
    if (mode === 'mcap' && valuationContextRef.current !== context) {
      setValuation(null);
      datafeedRef.current?.selectResolution(interval);
    }
    valuationContextRef.current = context;
    const widget = widgetRef.current;
    if (widget && chartReadyRef.current) {
      const chart = widget.activeChart();
      if (String(chart.resolution()) !== interval) {
        sparsePendingRef.current = true;
        void chart.setResolution(interval as ResolutionString);
      }
      return;
    }
    const datafeed = datafeedRef.current;
    if (
      !datafeed ||
      accessibleIntervalRef.current === null ||
      accessibleIntervalRef.current === interval
    )
      return;
    datafeed.subscribeBars({}, interval, () => {}, 'accessible-chart');
    accessibleIntervalRef.current = interval;
  }, [interval, mode, loaded, accessibleGeneration]);

  useEffect(() => {
    const palette = readChartPalette();
    const markPalette: ChartMarkPalette | undefined =
      palette.up && palette.down && palette.onAccent
        ? { buy: palette.up, sell: palette.down, label: palette.onAccent }
        : undefined;
    const byWallet = new Map(markerActors.map((actor) => [actor.wallet, actor]));
    const presentation: ChartMarkPresentation = {
      enabled: settings.markers,
      palette: markPalette,
      decorate: (marker) => {
        const actor = byWallet.get(marker.actor.toLowerCase());
        const name = actor?.name ?? shortAddress(marker.actor);
        return { name, label: initialsOf(name), imageUrl: actor?.avatarUrl ?? null };
      },
    };
    presentationRef.current = presentation;
    const datafeed = datafeedRef.current;
    if (!datafeed) return;
    datafeed.setMarkPresentation(presentation);
    const widget = widgetRef.current;
    if (!widget || !chartReadyRef.current) return;
    if (settings.markers) widget.activeChart().refreshMarks();
    else widget.activeChart().clearMarks();
  }, [settings.markers, markerActors, accessibleGeneration, scheme]);

  const timeframe = resolutionToWsTimeframe(interval);
  // A pool with no recorded fill has no candles: its newest trade page is empty with no older cursor
  // and no candle has arrived. That is an empty chart, not a failure.
  const firstTrades = useMarketTrades(poolAddress);
  const noTrades =
    answer === 'answered' && emptyCandles && !historyFailed && !error &&
    view.rows.length === 0 && !firstTrades.data?.data.items.length &&
    (noTradesYet || firstTrades.data?.nextCursor === null) &&
    !Number(snapshot.data?.stats?.txCount24h);
  const failed = historyFailed || !!error || (emptyCandles && !noTrades && !firstTrades.isPending && !view.rows.length);
  const showPrices = tableOpen ?? failed;
  const pending = answer === 'waiting' || (answer === 'answered' && !emptyCandles && !paintReady) ||
    (emptyCandles && !noTrades && !firstTrades.data && firstTrades.isPending);
  const valuationBlocked = mode === 'mcap' && valuation !== null && valuation.state !== 'ready';
  const openingQuote = usePoolDetailListings(noTrades && snapshot.data ? [poolAddress] : []);
  const openingPrice = openingQuote.data?.[poolAddress.toLowerCase()]?.spotPrice ?? null;
  const stalled = answer === 'stalled' && !failed && !noTrades && !valuationBlocked;
  const preview = initialChart?.pool === poolAddress && interval === '5' && mode === 'price' &&
    !retryGeneration && !paintReady ? initialChart : undefined;
  const retryChart = useCallback(() => {
    setError(null);
    setLoaded(false);
    setRetryGeneration((value) => value + 1);
  }, []);

  return (
    <section
      aria-label="Price chart"
      data-chart-surface
      className="flex w-full max-w-full flex-col overflow-hidden bg-surface-1"
    >
      <ChartToolbar
        interval={interval}
        onIntervalChange={setIntervalValue}
        mode={mode}
        onModeChange={(next) => update({ mode: next })}
        mcapDisabledReason={mcapDisabledReason}
        markers={settings.markers}
        onMarkersChange={(next) => update({ markers: next })}
        markerActors={markerActors}
        freshness={onReconnect ? { ...freshness, connectionStatus: 'offline', lagReason: null } : freshness}
        loading={!failed && !noTrades && !preview && (pending || !loaded)}
        stale={stale}
        staleSourceTime={staleSourceTime}
        noTrades={noTrades}
        waitingForFirstTrade={noTrades}
        onRetry={onReconnect ?? (() => retryRef.current?.())}
        className="bg-surface-1"
      />
      <ChartSplit
        height={height}
        onHeightChange={setHeight}
        min={CHART_MIN_HEIGHT}
        max={CHART_MAX_HEIGHT}
        defaultHeight={CHART_DEFAULT_HEIGHT}
      >
        <div
          ref={containerRef}
          role="group"
          tabIndex={0}
          aria-label="Interactive price chart. Press Enter to explore the chart and Escape to return to the page."
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target === event.currentTarget) {
              event.preventDefault();
              event.currentTarget.querySelector('iframe')?.focus();
            }
          }}
          inert={
            !loaded || pending || failed || stalled || noTrades || valuationBlocked
          }
          aria-hidden={
            !loaded || pending || failed || stalled || noTrades || valuationBlocked
          }
          data-chart-canvas
          style={{
            visibility:
              !loaded || pending || failed || stalled || noTrades || valuationBlocked
                ? 'hidden'
                : 'visible',
          }}
          className="absolute inset-0 h-full w-full outline-none after:pointer-events-none after:absolute after:inset-0 after:z-20 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus data-[chart-focus]:after:outline-2 data-[chart-focus]:after:-outline-offset-2 data-[chart-focus]:after:outline-focus"
        />
        {(!loaded || pending) &&
        !failed &&
        !stalled &&
        !noTrades &&
        !valuationBlocked ? (
          <div
            role="status"
            className="absolute inset-0 flex items-center justify-center bg-surface-1 text-sm text-text-faint"
          >
            {preview ? (
              <Suspense fallback="Loading chart...">
                <OpeningCandles initial={preview} height={height} />
              </Suspense>
            ) : 'Loading chart...'}
          </div>
        ) : null}
        {noTrades ? (
          <div
            data-chart-empty
            className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-surface-1"
          >
            <EmptyState
              icon={CandlestickChart}
              title="No trades yet"
              body="The chart starts with the first trade."
            />
            <p data-opening-price className="px-4 text-center text-xs text-text-muted tabular-nums">
              Opening price{' '}
              {openingPrice === null ? (
                <span aria-label="Opening price not available yet">—</span>
              ) : (
                formatSpotPrice(openingPrice)
              )}
            </p>
            {openingQuote.isError ? (
              <ErrorState
                variant="inline"
                message="Opening price can't load right now"
                onRetry={() => {
                  void openingQuote.refetch();
                }}
              />
            ) : null}
          </div>
        ) : null}
        {stalled ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface-1 p-4">
            <UnavailableState
              variant="chip"
              surface={1}
              wrap
              title="Chart data"
              operation={CANDLE_HISTORY_OPERATION}
              status={null}
              onRetry={retryChart}
            />
          </div>
        ) : null}
        {failed && !noTrades && !valuationBlocked ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-surface-1 p-4 text-center">
            <ErrorState
              variant="chip"
              wrap
              message="Chart can't load right now"
              onRetry={retryChart}
            />
            <p className="text-xs text-text-faint">Prices are still listed below.</p>
          </div>
        ) : null}
        {valuationBlocked && !noTrades ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-surface-1 p-4">
            {valuation.state === 'unsupported' ? (
              <UnavailableState
                variant="chip"
                surface={1}
                wrap
                title="Market cap history"
                operation={valuation.operation}
                status={valuation.status}
                message={valuation.message}
                onRetry={onReconnect ?? (() => retryRef.current?.())}
              />
            ) : (
              // A genuine failure (not an unserved route): an error chip, with the operation kept as developer detail.
              <StateNotice
                kind="error"
                wrap
                detail={VALUATION_HISTORY_OPERATION}
                onRetry={onReconnect ?? (() => retryRef.current?.())}
              >
                Market cap chart can&apos;t load right now
              </StateNotice>
            )}
            <Button variant="secondary" size="sm" onClick={() => update({ mode: 'price' })}>
              Show price instead
            </Button>
          </div>
        ) : null}
      </ChartSplit>
      <div className="flex flex-col gap-2 bg-surface-1 px-3 py-2">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={showPrices}
          aria-controls="canonical-chart-table"
          onClick={() => setTableOpen(!showPrices)}
          className="self-start"
        >
          {showPrices ? 'Hide price list' : 'Show price list'}
        </Button>
        {showPrices ? (
          <ChartPriceList
            view={view}
            timeframe={timeframe}
            decimals={token?.decimalsQuality === 'verified' ? token.decimals : null}
            symbol={displayCoinText(symbol ?? token?.symbol, null)}
          />
        ) : null}
      </div>
    </section>
  );
}

// Stream the opening prices independently of the interactive library. A
// paginated prefix could be years old, so leave that case to the datafeed.
function OpeningCandles({ initial, height }: {
  initial: NonNullable<TvChartProps['initialChart']>;
  height: number;
}) {
  const page = use(initial.page);
  if (!page || page.nextCursor || page.quality === 'quarantined' || page.quality === 'stale' ||
      !page.watermark || page.watermark.integrity === 'quarantined' || !page.data.items.length) return <>Loading chart...</>;

  let previous: number | undefined;
  let last = -1;
  const bars = [];
  try {
    const stats = initial.detail?.data.stats ?? null;
    if (page.data.items.length <= OPENING_BARS && initial.detail) {
      const price = chartStartingReference(initial.detail, initial.pool)?.price;
      if (price) previous = displayRatio(price.numerator, price.denominator);
    }
    for (const candle of page.data.items.slice(-OPENING_BARS - 1)) {
      if (candle.poolAddress.toLowerCase() !== initial.pool || candle.interval !== '5m' ||
          candle.snapshotId !== page.data.snapshotId || candle.seriesModelVersion !== page.data.seriesModelVersion)
        return <>Loading chart...</>;
      const bar = withChartQuote(
        continuousBar(canonicalCandleToDisplayBar(candle), previous),
        candleStats(candle, initial.pool, page.watermark, stats),
        'price'
      );
      if (bar.time <= last || bar.time >= initial.to * 1000) return <>Loading chart...</>;
      previous = bar.close;
      last = bar.time;
      bars.push(bar);
    }
  } catch {
    return <>Loading chart...</>;
  }
  const visible = bars.slice(-OPENING_BARS);
  const low = Math.min(...visible.map(bar => bar.low));
  const high = Math.max(...visible.map(bar => bar.high));
  // Match the widget's linear scale: the margins are percentages of pane
  // height and the last addressable row is height - 1.
  const pane = estimatedPaneHeight(height);
  const margins = chartPaneMargins(pane, 0);
  const top = pane * margins.top / 100;
  const span = pane - 1 - top - pane * margins.bottom / 100;
  const y = (price: number) => top + span * (high === low ? 0.5 : (high - price) / (high - low));
  const closeRow = Math.round(y(visible[visible.length - 1].close));
  return (
    <svg viewBox={`0 0 680 ${height}`} preserveAspectRatio="none" role="img" aria-label="Five-minute price candles"
      data-opening-candles data-close={previous} data-row={closeRow} className="h-full w-full">
      <line x1={0} x2={680} y1={closeRow + 0.5} y2={closeRow + 0.5}
        stroke={visible.at(-1)!.close >= visible.at(-1)!.open ? 'var(--sl-candle-up)' : 'var(--sl-candle-down)'} strokeDasharray="2 2" />
      {visible.map(({ time, open, close, high, low }, index) => {
        const x = 650 - (visible.length - 1 - index) * 8;
        return (
          <g key={time} color={close >= open ? 'var(--sl-candle-up)' : 'var(--sl-candle-down)'}>
            <line x1={x} x2={x} y1={y(high)} y2={y(low)} stroke="currentColor" />
            <rect x={x - 2.5} y={y(Math.max(open, close))} width={5} height={Math.max(1, Math.abs(y(open) - y(close)))} fill="currentColor" />
          </g>
        );
      })}
    </svg>
  );
}

const PRICE_LIST_DIGITS = 40;

/** An exact chart price (a decimal, or a ratio that does not end in decimals) as a decimal string, cut at 40 places. */
function priceListDecimal(value: string): string | null {
  if (/^\d+(?:\.\d+)?$/.test(value)) return value;
  const ratio = /^(\d+)\/([1-9]\d*)$/.exec(value);
  if (!ratio) return null;
  const numerator = BigInt(ratio[1]);
  const denominator = BigInt(ratio[2]);
  const scaled = (numerator * 10n ** BigInt(PRICE_LIST_DIGITS)) / denominator;
  const text = scaled.toString().padStart(PRICE_LIST_DIGITS + 1, '0');
  const fraction = text.slice(-PRICE_LIST_DIGITS).replace(/0+$/, '');
  return `${text.slice(0, -PRICE_LIST_DIGITS)}${fraction ? `.${fraction}` : ''}`;
}

/** A price cell in the project's price notation; anything that is not a price stays as served. */
function priceListPrice(value: string): string {
  const decimal = priceListDecimal(value);
  return decimal === null ? value : formatSpotPrice(decimal);
}

/** A dollar volume cell, compact like every other dollar figure on the page. */
function priceListUsd(value: string): string {
  const decimal = priceListDecimal(value);
  return decimal === null ? value : formatCompactUsd(Number(decimal));
}

/** "2026-12-11 14:05" in UTC, as the caption states; seconds for single trades. */
function priceListTime(value: string | number, seconds = false): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const iso = date.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, seconds ? 19 : 16)}`;
}

/** A coin volume cell in coins, compact like the page's other figures; no amount without verified decimals. */
function priceListCoins(raw: string, decimals: number | null): string {
  return decimals === null || !/^\d+$/.test(raw) ? '—' : formatTokenAmount(raw, decimals);
}

/** A marked trade's coin amount as the trade feed shows it, with the coin's symbol; no amount without verified decimals. */
function priceListTradeCoins(raw: string, decimals: number | null, symbol: string | null): string {
  const amount = priceListCoins(raw, decimals);
  return amount === '—' || !symbol ? amount : `${amount} ${symbol}`;
}

/**
 * The list under the chart: candle prices and the trades marked on the chart, for every visible bar.
 * `decimals` is the coin's verified decimals from the pool snapshot; null when not verified.
 * `symbol` is the coin's display symbol, the unit of the marked trades' coin amounts.
 */
export function ChartPriceList({
  view,
  timeframe,
  decimals = null,
  symbol = null,
}: {
  view: ChartAccessibleView;
  timeframe: string;
  decimals?: number | null;
  symbol?: string | null;
}) {
  const marked = view.markers.filter((marker) => marker.interval === timeframe);
  const loading = view.annotationState === 'unavailable';
  // "Some trades are not marked" needs marks on this timeframe and a read that left some out.
  const status = loading
    ? 'Trade markers are still loading.'
    : marked.length === 0
      ? null
      : view.annotationState === 'partial'
        ? 'Some trades are not marked on the chart.'
        : 'Trade markers are up to date.';
  return (
    <div
      id="canonical-chart-table"
      className="flex flex-col gap-3 rounded-md bg-surface-2 p-3 text-xs text-text-muted"
    >
      {status ? <p role="status">{status}</p> : null}
      <div
        tabIndex={0}
        role="region"
        aria-label="Prices and volume"
        className="overflow-x-auto"
      >
        <table className="w-full text-left">
          <caption className="pb-2 text-left text-text-faint">
            Prices in dollars, every {timeframe}, times in UTC
          </caption>
          <thead>
            <tr>
              {[
                'Time',
                'Open',
                'High',
                'Low',
                'Close',
                'Volume ($)',
                'Volume (coin)',
                'Version',
              ].map((label) => (
                <th key={label} scope="col" className="whitespace-nowrap p-2 font-bold text-text-faint">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows
              .filter((row) => row.interval === timeframe)
              .map((row) => (
                <tr key={row.start} className="odd:bg-surface-3">
                  <th scope="row" className="whitespace-nowrap p-2 font-semibold">
                    <time dateTime={row.start}>{priceListTime(row.start)}</time>
                  </th>
                  {[
                    row.open,
                    row.high,
                    row.low,
                    row.close,
                    row.volumeUsdl,
                    row.volumeTokenRaw,
                    row.revision,
                  ].map((value, index) => (
                    <td
                      key={index}
                      data-numeric
                      className="whitespace-nowrap p-2 text-right font-mono tabular-nums"
                    >
                      {index < 4
                        ? priceListPrice(value)
                        : index === 4
                          ? priceListUsd(value)
                          : index === 5
                            ? priceListCoins(value, decimals)
                            : value}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {view.rows.length === 0 ? <p>No trades in this range yet</p> : null}
      {loading ? null : marked.length === 0 ? (
        <p role="status" data-slot="price-list-no-marks" className="text-text-muted">
          No trades are marked on the chart
        </p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Trades on the chart"
          className="overflow-x-auto"
        >
          <table className="w-full text-left">
            <caption className="pb-2 text-left text-text-faint">
              Trades shown on the chart
            </caption>
            <thead>
              <tr>
                {[
                  'Date',
                  'Type',
                  'Amount',
                  'USDL',
                  'Price',
                  'Transaction',
                  'Account',
                  'Source',
                ].map((label) => (
                  <th key={label} scope="col" className="whitespace-nowrap p-2 font-bold text-text-faint">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {marked.map((marker) => (
                <tr key={marker.id} className="odd:bg-surface-3">
                  <td className="whitespace-nowrap p-2">
                    <time dateTime={new Date(marker.time * 1000).toISOString()}>{priceListTime(marker.time * 1000, true)}</time>
                  </td>
                  {[
                    marker.side,
                    marker.tokenAmountRaw,
                    marker.usdlAmountRaw,
                    marker.executionPrice,
                    marker.transactionHash,
                    marker.actor,
                    marker.actorBasis,
                  ].map((value, index) => (
                    <td
                      key={index}
                      data-numeric
                      className="whitespace-nowrap p-2 text-right font-mono tabular-nums"
                    >
                      {index === 1
                        ? priceListTradeCoins(value, decimals, symbol)
                        : index === 2
                          ? formatUsdl(value)
                          : index === 3
                            ? priceListPrice(value)
                            : value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
