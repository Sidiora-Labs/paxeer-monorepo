import type { Preview } from '@/page-modules/token/trade-preview';

export type PreviewLayerBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

type Entry = { preview: Preview; left?: number; buckets: Map<number, number | null> };
type PreviewValue = (preview: Preview) => number | undefined;
type TradePreviewLayerOptions = { now?: () => number; priceOf?: PreviewValue };

const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

function keyOf(preview: Preview) {
  return `${preview.position.transactionHash.toLowerCase()}:${preview.ordinal}`;
}

function orderOf(preview: Preview): [bigint, bigint] {
  return [BigInt(preview.sequence), BigInt(preview.ordinal)];
}

function compareOrder(left: Preview, right: Preview) {
  const [leftSequence, leftOrdinal] = orderOf(left);
  const [rightSequence, rightOrdinal] = orderOf(right);
  return leftSequence < rightSequence ? -1 : leftSequence > rightSequence ? 1
    : leftOrdinal < rightOrdinal ? -1 : leftOrdinal > rightOrdinal ? 1 : 0;
}

function intervalSeconds(interval: string) {
  const value = interval.endsWith('m') ? Number(interval.slice(0, -1)) * 60
    : interval.endsWith('h') ? Number(interval.slice(0, -1)) * 3600
      : interval.endsWith('d') ? Number(interval.slice(0, -1)) * 86400
        : interval.endsWith('w') ? Number(interval.slice(0, -1)) * 604800 : Number(interval);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid preview interval ${interval}`);
  return value;
}

/** Stateful overlay for provisional trades. It has no React or charting-library dependency. */
export class TradePreviewLayer {
  private readonly entries = new Map<string, Entry>();
  private readonly clock: () => number;
  private readonly priceOf: PreviewValue;

  constructor(options?: TradePreviewLayerOptions) {
    const config: TradePreviewLayerOptions = options ?? {};
    this.clock = config.now ?? (() => Date.now());
    this.priceOf = config.priceOf ?? ((preview: Preview): number | undefined => {
      try { return Number(BigInt(preview.priceWad)) / 1e18; } catch { return undefined; }
    });
  }

  set(previews: readonly Preview[], now: number): number | undefined {
    const incoming = new Map(previews.map((preview) => [keyOf(preview), preview]));
    for (const [key, entry] of this.entries) {
      if (entry.left !== undefined && incoming.has(key)) entry.left = undefined;
      else if (!incoming.has(key) && entry.left === undefined) entry.left = now;
      if (entry.left !== undefined && entry.left + 1500 <= now) this.entries.delete(key);
    }
    for (const [key, preview] of incoming) {
      const current = this.entries.get(key);
      if (current) current.preview = preview;
      else this.entries.set(key, { preview, buckets: new Map() });
    }
    return this.nextDue();
  }

  nextDue() {
    let due: number | undefined;
    for (const entry of this.entries.values()) if (entry.left !== undefined) due = due === undefined ? entry.left + 1500 : Math.min(due, entry.left + 1500);
    return due;
  }

  expire(now: number) {
    for (const [key, entry] of this.entries) if (entry.left !== undefined && entry.left + 1500 <= now) this.entries.delete(key);
    return this.nextDue();
  }

  previews(now = Date.now()): Preview[] {
    return [...this.entries.values()]
      .filter((entry) => entry.left === undefined || entry.left + 1500 > now)
      .map((entry) => entry.preview);
  }

  bucket(preview: Preview, interval: string, now: number): number | null {
    const entry = this.entries.get(keyOf(preview));
    if (!entry) return null;
    const seconds = intervalSeconds(interval);
    if (!entry.buckets.has(seconds)) {
      const current = Math.floor(now / 1000);
      const start = Math.floor(current / seconds) * seconds;
      const offset = current - start;
      entry.buckets.set(seconds, offset < 3 || seconds - offset < 3 ? null : start);
    }
    return entry.buckets.get(seconds)!;
  }

  forget(preview: Preview) {
    const key = keyOf(preview);
    this.entries.delete(key);
  }

  contains(candle: { lastPosition: { height: string; logIndex: string; transactionHash: string } }, preview: Preview): boolean {
    const last = candle.lastPosition;
    const height = BigInt(preview.position.height);
    const lastHeight = BigInt(last.height);
    if (height < lastHeight) return true;
    if (height > lastHeight) return false;
    if (preview.globalIndex) return BigInt(preview.globalIndex) <= BigInt(last.logIndex);
    const lastEntry = [...this.entries.values()].find((entry) => entry.preview.position.transactionHash.toLowerCase() === last.transactionHash.toLowerCase());
    if (!lastEntry) return preview.position.transactionHash.toLowerCase() === last.transactionHash.toLowerCase();
    const [sequence, ordinal] = orderOf(preview);
    const [lastSequence, lastOrdinal] = orderOf(lastEntry.preview);
    return sequence < lastSequence || sequence === lastSequence && ordinal <= lastOrdinal;
  }

  bars(
    latestCandle: { start: string; interval?: string; lastPosition: { height: string; logIndex: string; transactionHash: string } },
    latestBar: PreviewLayerBar,
    interval: string,
    now: number,
    value: (preview: Preview) => number | undefined,
  ): PreviewLayerBar[] {
    const latestStart = Date.parse(latestCandle.start) / 1000;
    const pending = this.previews(now)
      .filter((preview) => !this.contains(latestCandle, preview))
      .map((preview) => ({ preview, bucket: this.bucket(preview, interval, now) }))
      .filter((item): item is { preview: Preview; bucket: number } => item.bucket !== null && item.bucket >= latestStart)
      .sort((a, b) => compareOrder(a.preview, b.preview));
    const groups = new Map<number, typeof pending>();
    for (const item of pending) groups.set(item.bucket, [...(groups.get(item.bucket) ?? []), item]);
    const result: PreviewLayerBar[] = [];
    let previous = latestBar;
    for (const bucket of [...groups.keys()].sort((a, b) => a - b)) {
      const values = groups.get(bucket)!.map((item) => value(item.preview)).filter((item): item is number => item !== undefined && Number.isFinite(item));
      if (!values.length) continue;
      const volume = groups.get(bucket)!.reduce((sum, item) => {
        const itemValue = value(item.preview);
        const amount = Number(item.preview.usdlAmountRaw) / 1e6;
        return itemValue === undefined || !Number.isFinite(itemValue) || !Number.isFinite(amount)
          ? sum
          : sum + amount;
      }, 0);
      const current = bucket === latestStart;
      const open = current ? previous.open : previous.close;
      const bar = {
        time: bucket * 1000,
        open,
        high: current ? Math.max(previous.high, open, ...values) : Math.max(open, ...values),
        low: current ? Math.min(previous.low, open, ...values) : Math.min(open, ...values),
        close: values[values.length - 1],
        volume: current ? previous.volume + volume : volume,
      };
      result.push(bar);
      previous = bar;
    }
    return result;
  }

  bar(
    latestCandle: { start: string; interval?: string; lastPosition: { height: string; logIndex: string; transactionHash: string } },
    latestBar: PreviewLayerBar,
  ): PreviewLayerBar | undefined {
    const interval = latestCandle.interval ?? '1m';
    return this.bars(latestCandle, latestBar, interval, this.clock(), this.priceOf)[0];
  }
}

export function createTradePreviewLayer() {
  return new TradePreviewLayer();
}

export { INTERVALS as TRADE_PREVIEW_INTERVALS, keyOf as tradePreviewKey };
