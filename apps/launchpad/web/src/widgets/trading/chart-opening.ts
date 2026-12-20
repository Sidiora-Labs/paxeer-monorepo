import { loadChartEntry } from './chart-scripts';
import type { IChartingLibraryWidget } from '../../../public/charting_library/charting_library';
import type { chartModeFeed } from './chart-mode-feed';
import type { ChartInterval } from '../coin/use-chart-settings';
import type { chartLibraryConfig, chartSymbolInfo, openingPriceBars } from './udf-datafeed';

type Feed = ReturnType<typeof chartModeFeed>;
export interface DailyPreview {
  pool: string;
  closes: number[];
  label: string;
}

export interface ChartSeed {
  pool: string;
  now: number;
  interval: ChartInterval;
  documents: [string, unknown][];
  config?: ReturnType<typeof chartLibraryConfig>;
  info?: ReturnType<typeof chartSymbolInfo>;
  bars?: ReturnType<typeof openingPriceBars>;
  labels?: Record<string, string>;
  historyOnly?: boolean;
}

export interface ChartOpening {
  interval: ChartInterval;
  seed?: ChartSeed;
  tap?: import('./chart-tap').ChartTap & { page: ReturnType<typeof import('./chart-preview').previewTap> };
  ordinary?: () => void;
  historyAnswered?: boolean;
  getBars?: Feed['getBars'];
  preview: (seed: ChartSeed | DailyPreview) => void;
  receive: (seed: ChartSeed) => void;
  take: (url: URL, signal: AbortSignal) => Promise<Response> | undefined;
  attach: (feed: Feed) => void;
  recover: (read: (signal: AbortSignal) => Promise<Feed>) => Promise<void>;
  widget?: IChartingLibraryWidget;
  cancel: () => void;
}

export type ChartCanvas = HTMLDivElement & { opening?: ChartOpening; preview?: ChartOpening['preview'] };

interface Options {
  entry: string;
  path: string;
  key: string;
  intervals: ChartInterval[];
  look: object;
  frames: object[];
}

// This runs in the first HTML chunk, before the market or even the pool is
// known. The symbol is local to the widget. Only resolveSymbol binds a pool.
export function startChart(options: Options, prepare: (element: HTMLElement) => () => void,
                           canvas = document.currentScript?.previousElementSibling as ChartCanvas | null,
                           load = loadChartEntry) {
  if (!canvas?.hasAttribute('data-chart-canvas') || canvas.opening) return;
  const host = canvas;
  let interval: ChartInterval = '5';
  let cap = false;
  try {
    const saved = JSON.parse(localStorage.getItem(options.key) || 'null');
    if (options.intervals.includes(saved?.interval)) interval = saved.interval;
    cap = saved?.mode === 'mcap';
  } catch {
    // Storage may be unavailable or corrupt.
  }

  // Keep the preview outside the widget's container. The library replaces
  // its children while constructing the frame.
  const preview = host.previousElementSibling as HTMLElement | null;
  function previewPrice(seed: ChartSeed | DailyPreview) {
    if (cancelled || (feed && feed.symbol() !== seed.pool) ||
        (opening.seed && opening.seed.pool !== seed.pool) ||
        (host.dataset.chartPool && host.dataset.chartPool !== seed.pool)) return;
    if (!preview?.hasAttribute('data-chart-preview') || cap || !preview.hidden ||
        host.dataset.chartReady === 'true') return;
    const daily = 'closes' in seed;
    if (daily ? interval !== '5' : seed.historyOnly || interval !== seed.interval) return;
    const closes = daily ? seed.closes : seed.bars?.map(bar => bar.close);
    if (!closes?.length) return;
    const last = closes[closes.length - 1];
    const low = Math.min(...closes);
    const span = Math.max(...closes) - low;
    const line = preview.querySelector('polyline');
    const label = preview.querySelector('span');
    const text = daily ? seed.label : seed.labels?.[last];
    if (!line || !label || !text) return;
    // Occupied buckets, like the interactive chart. Center a flat market.
    const points = closes.map((value, i) =>
      (100 * i / Math.max(1, closes.length - 1)) + ',' + (span ? 92 - 84 * (value - low) / span : 50)
    );
    line.setAttribute('points', points.length === 1 ? '0,50 100,50' : points.join(' '));
    preview.style.color = last >= closes[0] ? 'var(--sl-candle-up)' : 'var(--sl-candle-down)';
    label.textContent = 'C ' + text;
    const period = preview.querySelector('small');
    if (period && daily) period.textContent = 'Daily closes';
    preview.hidden = false;
  }

  let feed: Feed | undefined;
  let fallback: Feed | undefined;
  let recovery: AbortController | undefined;
  let cancelled = false;
  const queue: (() => void)[] = [];
  const documents = new Map<string, unknown>();
  let staging: HTMLDivElement | undefined;
  let placement: MutationObserver | undefined;
  // On a phone document navigation the frame can execute from cache while
  // React is still revealing the streamed header. Give the seed a paint first.
  let entryReady = false;
  const phone = window.matchMedia?.('(max-width: 767px)').matches;
  const deferFrame = phone && document.currentScript?.previousElementSibling === host;
  const opening: ChartOpening = {
    interval,
    preview: previewPrice,
    receive(seed) {
      if (cancelled) return;
      if (feed) return previewPrice(seed);
      const initial = opening.seed;
      if (initial) {
        // Hydration supplies the documents omitted from the inline preview.
        // Never replenish a consumed page or mix two different snapshots.
        if (initial.documents.length || initial.pool !== seed.pool ||
            initial.now !== seed.now || initial.interval !== seed.interval) return;
        opening.seed = seed;
        for (const [path, body] of seed.documents) documents.set(path, body);
        return;
      }
      opening.seed = seed;
      previewPrice(seed);
      if (deferFrame && entryReady) afterPaint();
      for (const [path, body] of seed.documents) documents.set(path, body);
      if (cap || seed.interval !== interval || !seed.config || !seed.info || !seed.bars?.length) {
        openingHistory = false;
        opening.ordinary?.();
      }
      for (const send of queue.splice(0)) send();
    },
    take(url, signal) {
      const key = url.pathname + url.search;
      if (url.origin !== location.origin || !documents.has(key)) return;
      const value = documents.get(key);
      documents.delete(key);
      return signal.aborted ? Promise.reject(signal.reason) : Promise.resolve(Response.json(value));
    },
    async recover(read) {
      if (cancelled || feed || recovery || answered || cap) return;
      recovery = new AbortController();
      try {
        const target = await read(recovery.signal);
        if (cancelled || feed || answered) return target.dispose();
        fallback = target;
        for (const send of queue.splice(0)) send();
      } catch {
        // Identity may still be unavailable. Market attachment remains authoritative.
      }
    },
    attach(target) {
      recovery?.abort();
      feed = target;
      for (const send of queue.splice(0)) send();
    },
    cancel() {
      cancelled = true;
      if (preview?.hasAttribute('data-chart-preview')) preview.hidden = true;
      recovery?.abort();
      fallback?.dispose();
      placement?.disconnect();
      staging?.remove();
      queue.length = 0;
      documents.clear();
      if (host.opening === opening) delete host.opening;
    },
  };
  host.opening = opening;

  // A complete, validated price series can answer the library even if the
  // panels never settle. Keep subscriptions and all other reads for replay.
  let answered = false;
  let openingHistory = true;
  const datafeed = Object.fromEntries([
    'onReady', 'resolveSymbol', 'searchSymbols', 'getBars', 'getServerTime',
    'subscribeBars', 'unsubscribeBars', 'getMarks',
  ].map(name => [name, (...args: unknown[]) => {
    function send() {
      if (cancelled) return;
      const seed = opening.seed;
      // Metadata is useful even when history must use the ordinary reader.
      if (!feed && seed?.config && name === 'onReady')
        return setTimeout(args[0] as () => void, 0, seed.config);
      if (!feed && !cap && seed?.info && name === 'resolveSymbol')
        return setTimeout(args[1] as () => void, 0, { ...seed.info });
      // Attachment can land between symbol resolution and either history page.
      // Finish that pair from the same snapshot, independent of live stream resets.
      if (openingHistory && seed?.info && seed.config && seed.bars?.length && !cap &&
          seed.interval === interval && (!feed || feed.symbol() === seed.pool)) {
        const period = args[2] as { firstDataRequest?: boolean; to: number } | undefined;
        // The library asks for more after a short page. Only a proven
        // series start is eligible for an early answer.
        if (name === 'getBars' && answered && args[1] === interval && period &&
            period.to * 1000 <= seed.bars[0].time) {
          openingHistory = false;
          return setTimeout(() => {
            if (!cancelled) Reflect.apply(args[3] as () => void, null, [[], { noData: true }]);
          }, 0);
        }
        if (name === 'getBars' && !answered && args[1] === interval && period?.firstDataRequest &&
            seed.bars[seed.bars.length - 1].time < period.to * 1000) {
          answered = true;
          setTimeout(() => {
            if (cancelled) return;
            opening.historyAnswered = true;
            host.dataset.chartPath = 'fast';
            Reflect.apply(args[3] as () => void, null, [seed.bars, { noData: false }]);
            if (host.opening === opening) {
              host.dataset.chartPainted = 'true';
              host.style.visibility = 'visible';
            }
          }, 0);
          return;
        }
      }
      if (name === 'getBars' && seed && openingHistory) {
        openingHistory = false;
        opening.ordinary?.();
      }
      // A delayed market can borrow ordinary history reads. Only the live
      // feed may own subscriptions, including the first one after a short page.
      const target = feed ?? (name === 'onReady' || name === 'resolveSymbol' ||
        name === 'getBars' || name === 'getServerTime' ? fallback : undefined);
      if (target) {
        if (name === 'getBars' || name === 'subscribeBars') openingHistory = false;
        if (name === 'getBars' && !opening.historyAnswered) {
          for (const index of [3, 4]) {
            const callback = args[index];
            if (typeof callback !== 'function') continue;
            args[index] = (...values: unknown[]) => {
              if (cancelled) return;
              opening.historyAnswered = true;
              host.dataset.chartPath = 'ordinary';
              return Reflect.apply(callback, null, values);
            };
          }
        }
        return Reflect.apply(Reflect.get(target, name), target, args);
      }
      queue.push(send);
    }
    send();
  }]));

  // A widget constructed after hydration needs the same opening pair as
  // one mounted by the inline script, including the proven end of history.
  opening.getBars = datafeed.getBars;

  function mount() {
    if (cancelled || host.opening !== opening || !window.TradingView) return;
    // The root shell moves a hidden segment on reveal. A normal DOM move
    // reloads an iframe, so only start outside that segment with moveBefore.
    const target = host as ChartCanvas & { moveBefore?: (node: Node, child: Node | null) => void };
    if (!host.isConnected) {
      opening.cancel();
      return;
    }
    if (host.closest('[hidden]')) {
      if (placement) return;
      placement = new MutationObserver(mount);
      placement.observe(document, { subtree: true, childList: true, attributeFilter: ['hidden'] });
      if (!target.moveBefore) return;
      staging = document.createElement('div');
      staging.hidden = true;
      document.body.appendChild(staging);
    } else {
      placement?.disconnect();
      if (staging) {
        const frame = staging.querySelector('iframe');
        if (frame) target.moveBefore?.(frame, null);
        staging.remove();
        staging = undefined;
      }
    }
    if (opening.widget) return;
    const container = staging ?? host;
    const restore = prepare(container);
    try {
      const mode = document.documentElement.getAttribute('data-color-mode');
      const light = mode === 'light' || (mode === 'device' && matchMedia('(prefers-color-scheme: light)').matches);
      opening.widget = new window.TradingView.widget({
        ...options.look,
        container, datafeed, symbol: 'incipio', interval,
        custom_formatters: { priceFormatterFactory: (info: unknown) => ({
          format: (value: number) => feed?.formatter(info).format(value) ??
            opening.seed?.labels?.[value] ?? '$' + value.toPrecision(5),
        }) },
        library_path: options.path, locale: 'en', fullscreen: false, autosize: true,
        theme: light ? 'light' : 'dark', time_frames: options.frames,
      });
    } finally {
      restore();
    }
  }
  function afterPaint() {
    // A cached bundle can monopolize the main thread during the streamed
    // header reveal. Let hydration adopt first if the document is busy.
    const schedule = () => requestAnimationFrame(() => requestAnimationFrame(mount));
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', schedule, { once: true });
    else schedule();
  }
  function loaded() {
    entryReady = true;
    if (!phone) mount();
    // On a tap the route and the direct read can both be ready during
    // this commit. Let the browser paint before constructing the iframe.
    else if (!deferFrame || opening.seed) afterPaint();
    // With no seed, hydration constructs the ordinary widget.
  }
  if (document.querySelector?.('dialog[aria-labelledby="platform-rules-title"][open]')) return;
  if (window.TradingView) loaded();
  else void load(options.entry).then(loaded, () => {
    // Hydration owns retries and the accessible error state.
  });
}

export function openingScript(options: Options, prepare: (element: HTMLElement) => () => void) {
  const json = JSON.stringify(options).replaceAll('<', '\\u003c');
  return `(${startChart.toString()})(${json},${prepare.toString()},undefined,${loadChartEntry.toString()})`;
}

// Only an adopted widget gets this timer. Its replacement uses the normal
// constructor and cannot start another fallback.
export function watchChartOpening(retry: () => void, phone = false) {
  // The phone can still be parsing the first frame at six seconds.
  // Do not tear down a healthy widget in the middle of its first load.
  const timer = setTimeout(retry, phone ? 20000 : 6000);
  return () => clearTimeout(timer);
}
