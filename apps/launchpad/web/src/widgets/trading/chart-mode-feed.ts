import type { CanonicalSupply, ChartMode, createReplayUdfDatafeed } from './udf-datafeed';

type Replay = ReturnType<typeof createReplayUdfDatafeed>;
type Listener = Parameters<Replay['subscribeBars']>;
type Info = Parameters<Parameters<Replay['resolveSymbol']>[1]>[0];

/** One pool replay owns the canonical candles. Only the selected symbol owns a TV listener. */
export function chartModeFeed(replay: Replay, pool: string) {
  const price = pool.toLowerCase();
  const cap = price + '_MCAP';
  let info: Info | undefined;
  let mode: ChartMode = 'price';
  let generation = 0;
  // The library can return to an interval without asking getBars again. Retain
  // its canonical window across those jumps, never a formatted bar or a mark.
  const windows = new Map<string, ReturnType<Replay['canonicalWindow']>>();
  let lastResolution: string | undefined;
  let restore: string | undefined;
  let disposed = false;
  const symbol = () => mode === 'price' ? price : cap;
  const ticker = (value: unknown) => (value as Partial<Info> | null)?.ticker?.toLowerCase();
  const accepts = (value: unknown) => !disposed && (!ticker(value) || ticker(value) === symbol().toLowerCase());
  let stream: string | undefined;
  let listener: { guid: string; tick: Listener[2]; reset?: Listener[4] } | undefined;
  const pending = new Map<number, Parameters<Listener[2]>[0]>();

  // Retarget the existing canonical stream before TradingView detaches the
  // outgoing symbol. A callback already queued in the old unit is obsolete.
  function receiver(): Listener[2] {
    const id = generation;
    const resolution = stream;
    return bar => {
      if (disposed || id !== generation || stream !== resolution) return;
      if (listener) listener.tick(bar);
      else pending.set(bar.time, bar);
    };
  }

  return {
    ...replay,
    symbol,
    resetVisibleHistory() {
      windows.clear();
      replay.resetVisibleHistory();
    },
    mode: () => mode,
    selectMode(next: ChartMode, supply?: CanonicalSupply, resolution = lastResolution) {
      if (mode === next) return;
      replay.selectDisplay(next, supply);
      mode = next;
      generation++;
      listener = undefined;
      pending.clear();
      restore = resolution;
      if (stream) replay.retarget('chart-series', receiver());
    },
    formatter(value: unknown) {
      return replay.formatterFor(ticker(value) === cap.toLowerCase() ? 'mcap' : 'price');
    },
    resolveSymbol(name, resolve, error) {
      const id = generation;
      const isCap = name.toLowerCase() === cap.toLowerCase();
      const send = (base: Info) => {
        if (disposed || id !== generation) return;
        info = base;
        if (!isCap) return resolve({ ...base });
        const result = { ...base, name: cap, ticker: cap, description: base.description + ' (MCap)', pricescale: 100 };
        delete result.variable_tick_size;
        resolve(result);
      };
      if (info) setTimeout(send, 0, info);
      else replay.resolveSymbol(price, send, (reason) => {
        if (!disposed && id === generation) error(reason);
      });
    },
    getBars(value, resolution, period, result, error) {
      if (!accepts(value)) return;
      const id = generation;
      const current = () => !disposed && id === generation;
      const held = windows.get(resolution);
      if (held && restore === resolution && ticker(value)) {
        restore = undefined;
        try {
          const bars = replay.heldBars(held, resolution, period.to);
          if (bars.length) {
            setTimeout(() => { if (current()) result(bars, { noData: false }); }, 0);
            return;
          }
        } catch (reason) {
          error(String(reason));
          return;
        }
      }
      if (ticker(value)) restore = undefined;
      replay.getBars(value, resolution, period, (bars, meta) => {
        if (!current()) return;
        if (ticker(value)) {
          lastResolution = resolution;
          if (bars.length) windows.set(resolution, replay.canonicalWindow(resolution));
          else if (period.firstDataRequest) windows.delete(resolution);
        }
        result(bars, meta);
      }, (reason) => { if (current()) error(reason); });
    },
    getMarks(value, from, to, callback) {
      if (!accepts(value)) return;
      const id = generation;
      replay.getMarks(value, from, to, (marks) => {
        if (!disposed && id === generation)
          callback(marks.map(mark => ({ ...mark, id: mode + '-' + mark.id })));
      });
    },
    subscribeBars(value, resolution, tick, guid, reset = () => {}) {
      if (!accepts(value)) return;
      if (guid === 'accessible-chart') return replay.subscribeBars(value, resolution, tick, guid, reset);
      listener = { guid, tick, reset };
      lastResolution = resolution;
      if (stream !== resolution) {
        stream = resolution;
        pending.clear();
        replay.subscribeBars(value, resolution, receiver(), 'chart-series', () => listener?.reset?.());
      }
      for (const bar of pending.values()) tick(bar);
      pending.clear();
    },
    unsubscribeBars(guid: string) {
      if (guid === 'accessible-chart') replay.unsubscribeBars(guid);
      if (listener?.guid !== guid) return;
      listener = undefined;
      stream = undefined;
      replay.unsubscribeBars('chart-series');
    },
    dispose() {
      disposed = true;
      listener = undefined;
      pending.clear();
      windows.clear();
      replay.dispose();
    },
  } satisfies Partial<Replay> & Record<string, unknown>;
}
