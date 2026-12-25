import { SdkClient, decodeV2Contract, SnapshotStreamV2, browserStreamTransportV2, type StreamTransportV2, type StreamStateV2, type V2ContractTypes } from '@kindle/sdk';
import type { RankingsResponse, RankingSnapshot } from '../../../../../../sdk/launchpad/packages/production-contracts/src/types.gen';
import { execution, later, markPrice, projectStats, rememberMark, type LiveFill } from '@/core/market/live-fill';
import { isSharedMarketLineLive, subscribeMarketTopics, type MarketTopicSubscription } from '@/core/realtime/data-stream';
import { orderedTrades, freshness } from './market-presentation';
import { beforeFirstFrameTransport } from '@/core/realtime/topic-snapshot';
import type { Preview } from './trade-preview';
import { compareProjectionFills } from '@/core/market/preview-stats';

// The live token-page session rides the v2 stream contract core/api serves:
// GET /v2/snapshots on the api origin and WS /v2/stream on the stream origin.
type Trade = V2ContractTypes['Trade'];
type Watermark = V2ContractTypes['Watermark'];
type Price = V2ContractTypes['Price'];
type PoolStats = V2ContractTypes['PoolStats'];
type TopicSnapshot = V2ContractTypes['TopicSnapshot'];
type StreamEvent = V2ContractTypes['StreamEvent'];
type StreamState = StreamStateV2;
const decodeContract = decodeV2Contract;

/** Origin the page is served from; the public v2 transport only uses it for ticketed streams. */
function applicationOrigin(): string {
  return typeof window === 'undefined' ? 'https://localhost' : window.location.origin;
}

export const marketLimits = Object.freeze({ fills: 1000, rankingPage: 50, holderPage: 100, inactivePools: 20, priceIntervalMs: 16, freshnessIntervalMs: 1000 });
export function marketAddress(value: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new TypeError('Invalid chain125 pool address');
  return value.toLowerCase();
}
export function tradeKey(trade: Trade): string {
  if (trade.position.chainId !== '125') throw new TypeError('Unsupported trade chain');
  if (!/^0x[0-9a-fA-F]{64}$/.test(trade.position.transactionHash) || !/^(0|[1-9][0-9]{0,77})$/.test(trade.position.logIndex)) throw new TypeError('Invalid immutable trade identity');
  return `${trade.position.chainId}:${trade.position.transactionHash.toLowerCase()}:${trade.position.logIndex}`;
}
function canonicalContent(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalContent).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => JSON.stringify(key) + ':' + canonicalContent(item)).join(',') + '}';
  const text = JSON.stringify(value); if (text === undefined) throw new TypeError('Non-JSON market content'); return text;
}
export function mergeTradeHistory(previous: readonly Trade[], incoming: readonly Trade[], limit = marketLimits.fills): Trade[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > marketLimits.fills || incoming.length > marketLimits.fills || previous.length > marketLimits.fills) throw new RangeError('Trade history bound exceeded');
  const unique = new Map(previous.map(row => [tradeKey(row), row]));
  for (const row of incoming) unique.set(tradeKey(row), row);
  const rows = [...unique.values()];
  rows.sort((a, b) => {
    for (const field of ['height', 'transactionIndex', 'logIndex'] as const) {
      const x = BigInt(a.position[field]), y = BigInt(b.position[field]);
      if (x !== y) return x > y ? -1 : 1;
    }
    return tradeKey(a).localeCompare(tradeKey(b));
  });
  return orderedTrades(rows.slice(0, limit));
}
export function appendRankingPage(previous: RankingsResponse | null, next: RankingsResponse): RankingsResponse {
  const snapshot = next.data.snapshot;
  if (next.quality === 'quarantined' || snapshot.watermark.integrity === 'quarantined') throw new Error('Ranking integrity quarantined');
  if (snapshot.items.length > marketLimits.rankingPage) throw new RangeError('Ranking page exceeds50');
  if (snapshot.items.some(row => row.category !== snapshot.category || row.modelVersion !== snapshot.modelVersion)) throw new Error('Incompatible ranking page');
  if (new Set(snapshot.items.map(row => marketAddress(row.poolAddress))).size !== snapshot.items.length || new Set(snapshot.items.map(row => row.rank)).size !== snapshot.items.length) throw new Error('Duplicate ranking identity or rank');
  if (!previous) return next;
  const old = previous.data.snapshot;
  if (old.snapshotId !== snapshot.snapshotId || old.category !== snapshot.category || old.modelVersion !== snapshot.modelVersion) throw new Error('Ranking snapshot changed; reload the first page');
  const items = new Map(old.items.map(row => [marketAddress(row.poolAddress), row]));
  for (const row of snapshot.items) items.set(marketAddress(row.poolAddress), row);
  return { ...next, data: { snapshot: { ...snapshot, items: [...items.values()].sort((a, b) => a.rank - b.rank).slice(0, 100) } } };
}
export interface MarketLiveState {
  fill?: LiveFill;
  firstStateReady: boolean;
  noTradesYet: boolean;
  rows: readonly Trade[];
  price: Price | null;
  priceSequence: string | null;
  priceRevision: string | null;
  stats: PoolStats | null;
  statsGeneratedAt: string | null;
  watermark: Watermark | null;
  generatedAt: string | null;
  heartbeatAt: number | null;
  stream: StreamState;
  wasLive: boolean;
  circuitOpen: boolean;
  sharedLineLive: boolean;
  error: string | null;
  revision: string | null;
  sequence: string | null;
}
const initialState: MarketLiveState = Object.freeze({ firstStateReady: false, noTradesYet: false, rows: [], price: null, priceSequence: null, priceRevision: null, stats: null, statsGeneratedAt: null, watermark: null, generatedAt: null, heartbeatAt: null, stream: 'idle', wasLive: false, circuitOpen: false, sharedLineLive: false, error: null, revision: null, sequence: null });
export class MarketSession {
  private state: MarketLiveState = initialState;
  private listeners = new Set<() => void>();
  private revisions = new Map<string, bigint>();
  private readonly stream: SnapshotStreamV2;
  private priceTimer: ReturnType<typeof setTimeout> | null = null;
  private fillTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private pendingFills = new Map<string, Trade>();
  private pendingRevisions = new Map<string, bigint>();
  private fillBoundary: StreamEvent | null = null;
  private pendingPrice: StreamEvent | null = null;
  private pendingStats: StreamEvent | null = null;
  private hidden = false;
  private refreshingFirstTrade = false;
  private startedTopicHandoff = false;
  private waitingForTopics = false;
  private poolDetail: { stats: PoolStats; generatedAt: string } | null = null;
  private authorizationSignal: AbortSignal | undefined;
  private topicHeads = new Map<string, { revision: bigint; content: string; watermark: Watermark | null }>();
  private snapshotRecovery = false;
  private lastSnapshotGeneratedAt: string | null = null;
  private snapshotRequest = 0;
  readonly poolAddress: string;
  private detach?: () => void;
  private statsBase?: PoolStats;
  private overlays = new Map<string, LiveFill>();
  private previewPrices = new Map<string, bigint>();
  private previewIndexPrices = new Map<string, bigint>();
  private previewOrders = new Map<string, { sequence: string; ordinal: string }>();
  constructor(private client: SdkClient, poolAddress: string, source?: StreamTransportV2, private shared = false) {
    this.poolAddress = marketAddress(poolAddress);
    const native = beforeFirstFrameTransport(source ?? browserStreamTransportV2(client, { applicationOrigin: applicationOrigin(), snapshotPath: '/v2/snapshots' }, false), () => {
      this.waitingForTopics = true;
      if (this.poolDetail) this.setPoolDetail(this.poolDetail.stats, this.poolDetail.generatedAt);
    });
    const transport: StreamTransportV2 = {
      ...native,
      snapshot: async (topics, signal) => {
        const request = ++this.snapshotRequest;
        const result = await native.snapshot(topics, signal);
        if (request !== this.snapshotRequest) throw new Error('Older market snapshot response');
        return result;
      },
      connect: async input => {
        let subscriptionId: string | undefined;
        const connection = await native.connect({ ...input, receive: value => {
          if (input.signal.aborted) return;
          if (value !== null && typeof value === 'object' && 'op' in value) {
            const control = decodeContract('StreamControl', value);
            if (control.op === 'resnapshot_required' && (control.subscriptionId === null || control.subscriptionId === subscriptionId) && control.watermark?.integrity !== 'quarantined' && this.state.noTradesYet && !this.hidden && !this.authorizationSignal?.aborted) this.startedTopicHandoff = true;
            input.receive(value);
            if ((control.op === 'heartbeat' || control.op === 'checkpoint') && this.stream.state === 'live') this.update({ heartbeatAt: Date.now(), wasLive: true });
            return;
          }
          input.receive(value);
        } });
        return { ...connection, send: frame => { subscriptionId = frame.subscriptionId; connection.send(frame); } };
      },
    };
    this.stream = new SnapshotStreamV2({ transport, maxBuffer: marketLimits.fills,
      installSnapshot: snapshot => this.installSnapshot(snapshot),
      applyEvent: event => this.applyEvent(event),
      onState: (stream, reason) => {
        if (stream !== 'live' && stream !== 'replaying') this.clearFrames();
        if (stream === 'resync-required' && this.startedTopicHandoff) {
          this.startedTopicHandoff = false; this.refreshingFirstTrade = true;
          void this.start(); return;
        }
        if (this.refreshingFirstTrade) {
          if (stream === 'loading' || stream === 'replaying') return;
          this.refreshingFirstTrade = false;
        }
        if ((stream === 'stale' || stream === 'resync-required') && this.topicHeads.size > 0) this.snapshotRecovery = true;
        if (stream === 'live') this.retries = 0;
        this.update({ stream, circuitOpen: false, sharedLineLive: false, error: reason ?? null, ...((stream === 'stale' || stream === 'resync-required') ? { firstStateReady: true } : {}) });
        if ((stream === 'resync-required' || stream === 'stale') && !this.hidden && !this.retryTimer && this.retries < 3) this.retryTimer = setTimeout(() => { this.retryTimer = null; this.retries++; void this.start(); }, Math.min(5000, 500 * 2 ** this.retries));
      },
    });
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.state;
  getDiagnostics = () => ({ listeners: this.listeners.size, fills: this.state.rows.length, pendingFills: this.pendingFills.size, retainedRevisions: this.revisions.size, topicHeads: this.topicHeads.size, hidden: this.hidden, timers: Number(this.priceTimer !== null) + Number(this.fillTimer !== null) + Number(this.retryTimer !== null) });
  setPoolDetail(value: PoolStats | null, generatedAt: string) {
    if (!value) { this.poolDetail = null; return; }
    const stats = decodeContract('PoolStats', value);
    if (marketAddress(stats.poolAddress) !== this.poolAddress || stats.watermark.integrity === 'quarantined' || !Number.isFinite(Date.parse(generatedAt))) throw new Error('Invalid market pool detail');
    this.poolDetail = { stats, generatedAt };
    if (this.waitingForTopics) this.update({ noTradesYet: true, rows: [], price: null, priceSequence: null, priceRevision: null, stats, statsGeneratedAt: generatedAt, generatedAt, watermark: stats.watermark, revision: stats.watermark.projectionRevision, sequence: null, error: null });
  }
  private releaseInitialChart?: () => void;
  /** Join the initial interval in the same turn as trades, before the lazy chart mounts. */
  prepareChart(signal: AbortSignal) {
    this.releaseInitialChart = subscribeMarketTopics(this.client, {
      topics: [`market.candles.${this.poolAddress}.5m`], signal, onEvent: () => {},
    });
    signal.addEventListener('abort', this.releaseInitialChart, { once: true });
  }
  get subscribeCandles() {
    return this.shared ? (options: MarketTopicSubscription) => {
      const release = subscribeMarketTopics(this.client, options);
      this.releaseInitialChart?.();
      this.releaseInitialChart = undefined;
      return release;
    } : undefined;
  }
  receipt(fill: LiveFill) {
    if (fill.row.poolAddress !== this.poolAddress || this.state.rows.some(row => tradeKey(row) === tradeKey(fill.row))) return;
    this.update({ rows: mergeTradeHistory(this.state.rows, [fill.row]), fill, noTradesYet: false, firstStateReady: true });
  }
  /** Rows already applied to the current display stats by the session overlay. */
  getProjectionOverlays(): readonly LiveFill[] { return [...this.overlays.values()]; }
  /** Served stats before session overlays are projected onto the display row. */
  getStatsBase(): PoolStats | undefined { return this.statsBase; }
  /** Immutable trade identities already known by this session before stats catch up. */
  getProjectionRows(): readonly Trade[] { return this.state.rows; }
  /** Feed provisional prices only while the stats projection flag is enabled. */
  setProjectionPreviews(previews: readonly Preview[], enabled: boolean) {
    if (!enabled) {
      if (this.previewPrices.size || this.previewIndexPrices.size) {
        this.previewPrices.clear(); this.previewIndexPrices.clear();
        this.previewOrders.clear();
      }
      return;
    }
    let overlayChanged = false;
    for (const preview of previews) {
      const price = BigInt(preview.priceWad);
      const hash = preview.position.transactionHash.toLowerCase();
      this.previewPrices.set(hash, price);
      this.previewOrders.set(hash, { sequence: preview.sequence, ordinal: preview.ordinal });
      if (preview.globalIndex !== '') this.previewIndexPrices.set(`${hash}:${preview.globalIndex}`, price);
    }
    while (this.previewPrices.size > marketLimits.fills) this.previewPrices.delete(this.previewPrices.keys().next().value!);
    while (this.previewIndexPrices.size > marketLimits.fills) this.previewIndexPrices.delete(this.previewIndexPrices.keys().next().value!);
    while (this.previewOrders.size > marketLimits.fills) this.previewOrders.delete(this.previewOrders.keys().next().value!);
    for (const row of this.state.rows) {
      const price = this.previewPrice(row);
      if (price !== undefined && (!this.statsBase || later(row.position, this.statsBase.sourceUpperPosition))) {
        const key = tradeKey(row);
        const before = this.overlays.get(key);
        this.ensureProjectionOverlay(row, price, this.previewOrders.get(row.position.transactionHash.toLowerCase()));
        const after = this.overlays.get(key);
        if (after !== before) overlayChanged = true;
      }
    }
    if (overlayChanged && this.statsBase) this.update({ stats: this.statsBase });
  }
  private previewPrice(row: Trade): bigint | undefined {
    const hash = row.position.transactionHash.toLowerCase();
    return this.previewIndexPrices.get(`${hash}:${row.position.logIndex}`) ?? this.previewPrices.get(hash);
  }
  private ensureProjectionOverlay(row: Trade, spotWad: bigint, previewOrder?: { sequence: string; ordinal: string }, existing?: LiveFill) {
    const key = tradeKey(row);
    const current = existing ?? this.overlays.get(key);
    if (current?.spotWad !== undefined) return;
    if (current) {
      this.overlays.set(key, { ...current, spotWad, price: markPrice(current.price, String(spotWad)), ...(previewOrder ? { previewSequence: previewOrder.sequence, previewOrdinal: previewOrder.ordinal } : {}) });
      return;
    }
    const reference = this.state.price;
    if (!reference?.baseAsset.address || reference.baseAsset.decimals === null || !reference.quoteAsset?.address) return;
    const fill = execution(row, new Date().toISOString(), reference.baseAsset.address, reference.baseAsset.decimals, reference.quoteAsset.address);
    fill.spotWad = spotWad;
    fill.price = markPrice(fill.price, String(spotWad));
    if (previewOrder) {
      fill.previewSequence = previewOrder.sequence;
      fill.previewOrdinal = previewOrder.ordinal;
    }
    this.overlays.set(key, fill);
  }
  private update(change: Partial<MarketLiveState>) {
    if (change.stats) {
      this.statsBase = change.stats;
      for (const [key, fill] of this.overlays) {
        if (!later(fill.row.position, change.stats.sourceUpperPosition)) this.overlays.delete(key);
      }
    }
    const fill = change.fill ? (change.fill.spotWad === undefined
      ? (() => { const spotWad = this.previewPrice(change.fill!.row); const order = this.previewOrders.get(change.fill!.row.position.transactionHash.toLowerCase()); return spotWad === undefined ? change.fill! : { ...change.fill!, spotWad, price: markPrice(change.fill!.price, String(spotWad)), ...(order ? { previewSequence: order.sequence, previewOrdinal: order.ordinal } : {}) }; })()
      : change.fill) : undefined;
    if (fill) change.fill = fill;
    if (fill) {
      const key = tradeKey(fill.row);
      const previous = this.overlays.get(key);
      if (!previous || fill.spotWad !== undefined) this.overlays.set(key, fill);
      if (this.overlays.size > marketLimits.fills) this.overlays.delete(this.overlays.keys().next().value!);
      if (this.state.fill && !later(fill.row.position, this.state.fill.row.position)) delete change.fill;
      else change.price = fill.price;
    }
    if (fill || change.stats) {
      let stats = this.statsBase ?? this.poolDetail?.stats;
      if (stats) {
        const pending = [...this.overlays.values()].sort(compareProjectionFills);
        for (const item of pending) stats = projectStats(stats, item);
        change.stats = stats;
      }
    }
    const latest = change.fill ?? this.state.fill;
    if (latest && change.price?.source.position && later(latest.row.position, change.price.source.position)) change.price = latest.price;
    if (latest && change.noTradesYet && this.overlays.size) {
      change.rows = this.state.rows;
      change.noTradesYet = false;
      change.price = latest.price;
    }
    const rows = change.rows ?? this.state.rows;
    const stats = change.stats ?? this.state.stats;
    if (latest && stats?.spotPriceWad != null && rows[0] && tradeKey(rows[0]) === tradeKey(latest.row)) {
      change.price = markPrice(latest.price, stats.spotPriceWad);
      rememberMark(rows[0], stats);
    }
    this.state = { ...this.state, ...change };
    if (!this.hidden) for (const listener of this.listeners) { try { listener(); } catch { continue; } }
  }
  private clearFrames() {
    if (this.priceTimer) clearTimeout(this.priceTimer);
    if (this.fillTimer) clearTimeout(this.fillTimer);
    this.priceTimer = null; this.fillTimer = null;
    this.pendingFills.clear(); this.fillBoundary = null;
    this.pendingRevisions.clear();
    this.pendingPrice = null; this.pendingStats = null;
    const retained = new Set(this.state.rows.map(tradeKey));
    for (const identity of this.revisions.keys()) if (!retained.has(identity)) this.revisions.delete(identity);
  }
  private validateHead(event: StreamEvent, reconcileSnapshot = false) {
    const before = this.topicHeads.get(event.topic), revision = BigInt(event.revision), content = canonicalContent(event.payload);
    const canReconcile = reconcileSnapshot && (event.topic.startsWith('market.price.') || event.topic.startsWith('market.stats.')) && before?.watermark !== null && before?.watermark !== undefined && event.watermark !== null;
    if (before && (revision < before.revision || (revision === before.revision && content !== before.content)) && !canReconcile) throw new Error('Market projection revision conflict');
    if (before?.watermark && event.watermark) {
      const old = before.watermark, next = event.watermark;
      if (BigInt(next.height) < BigInt(old.height) || (next.height === old.height && next.blockHash.toLowerCase() !== old.blockHash.toLowerCase()) || (!canReconcile && BigInt(next.projectionRevision) < BigInt(old.projectionRevision))) throw new Error('Market snapshot watermark regression');
    }
    if (event.watermark?.integrity === 'quarantined') throw new Error('Market integrity quarantined');
    return { revision, content, watermark: event.watermark };
  }
  private installSnapshot(snapshot: TopicSnapshot) {
    if (this.lastSnapshotGeneratedAt && Date.parse(snapshot.generatedAt) < Date.parse(this.lastSnapshotGeneratedAt)) throw new Error('Market snapshot generatedAt regression');
    const reconcile = this.snapshotRecovery;
    const events = snapshot.topics.map(entry => decodeContract('StreamEvent', { ...entry, eventId: 'snapshot', occurredAt: snapshot.generatedAt, coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null }));
    let trade: Trade | null = null, price: Price | null = null, stats: PoolStats | null = null, boundary: StreamEvent | null = null, priceBoundary: StreamEvent | null = null, statsBoundary: StreamEvent | null = null;
    const heads = new Map(this.topicHeads);
    for (const event of events) {
      heads.set(event.topic, this.validateHead(event, reconcile));
      if (event.topic === `market.trades.${this.poolAddress}`) {
        trade = decodeContract('Trade', event.payload);
        if (marketAddress(trade.poolAddress) !== this.poolAddress) throw new Error('Snapshot trade belongs to another pool');
        tradeKey(trade); boundary = event;
        const current = this.revisions.get(tradeKey(trade));
        if (current !== undefined && BigInt(event.revision) < current) throw new Error('Snapshot trade revision regression');
      } else if (event.topic === `market.price.${this.poolAddress}`) { price = decodeContract('Price', event.payload); priceBoundary = event; }
      else if (event.topic === `market.stats.${this.poolAddress}`) {
        stats = decodeContract('PoolStats', event.payload);
        if (marketAddress(stats.poolAddress) !== this.poolAddress) throw new Error('Snapshot statistics belong to another pool');
        statsBoundary = event;
      } else throw new Error('Unexpected market snapshot topic');
    }
    const acceptedSnapshotGeneratedAt = snapshot.generatedAt;
    if (!stats || !statsBoundary) throw new Error('Incomplete market snapshot');
    this.waitingForTopics = false;
    if (!trade || !price || !boundary) {
      this.clearFrames(); this.topicHeads = heads; this.revisions.clear();
      this.update({ firstStateReady: true, noTradesYet: true, rows: [], price: null, priceSequence: null, priceRevision: null, stats, statsGeneratedAt: snapshot.generatedAt, generatedAt: snapshot.generatedAt, heartbeatAt: null, watermark: statsBoundary.watermark, revision: statsBoundary.revision, sequence: statsBoundary.sequence });
      this.lastSnapshotGeneratedAt = acceptedSnapshotGeneratedAt;
      this.snapshotRecovery = false;
      return;
    }
    const rows = mergeTradeHistory(this.state.rows, [trade]);
    this.clearFrames(); this.topicHeads = heads;
    this.revisions.set(tradeKey(trade), BigInt(boundary.revision));
    const retained = new Set(rows.map(tradeKey));
    for (const identity of this.revisions.keys()) if (!retained.has(identity)) this.revisions.delete(identity);
    this.update({ firstStateReady: true, noTradesYet: false, rows, price, priceSequence: priceBoundary?.sequence ?? null, priceRevision: priceBoundary?.revision ?? null, stats, statsGeneratedAt: snapshot.generatedAt, generatedAt: snapshot.generatedAt, heartbeatAt: null, watermark: boundary.watermark, revision: boundary.revision, sequence: boundary.sequence });
    this.lastSnapshotGeneratedAt = acceptedSnapshotGeneratedAt;
    this.snapshotRecovery = false;
  }
  private applyEvent(event: StreamEvent) {
    const head = this.validateHead(event);
    if (event.topic === `market.trades.${this.poolAddress}`) {
      const row = decodeContract('Trade', event.payload);
      if (marketAddress(row.poolAddress) !== this.poolAddress) throw new Error('Trade belongs to another pool');
      const key = tradeKey(row), revision = BigInt(event.revision);
      const current = this.pendingRevisions.get(key) ?? this.revisions.get(key);
      if ((current ?? -1n) > revision) return;
      if (current === revision) { const previous = this.pendingFills.get(key) ?? this.state.rows.find(item => tradeKey(item) === key); if (previous && canonicalContent(previous) !== canonicalContent(row)) throw new Error('Equal-revision trade attribution conflict'); }
      if (!this.pendingFills.has(key) && this.pendingFills.size >= marketLimits.fills) throw new Error('Fill render buffer exceeded; durable snapshot/replay required');
      this.pendingRevisions.set(key, revision);
      this.pendingFills.set(key, row);
      this.fillBoundary = event;
      if (!this.hidden && !this.fillTimer) this.fillTimer = setTimeout(() => {
        this.fillTimer = null;
        const fills = [...this.pendingFills.values()];
        const rows = mergeTradeHistory(this.state.rows, fills);
        for (const [identity, revision] of this.pendingRevisions) this.revisions.set(identity, revision);
        this.pendingRevisions.clear();
        this.pendingFills.clear();
        const retained = new Set(rows.map(tradeKey));
        for (const identity of this.revisions.keys()) if (!retained.has(identity)) this.revisions.delete(identity);
        const boundary = this.fillBoundary; this.fillBoundary = null;
        const reference = this.state.price;
        if (reference?.baseAsset.address && reference.quoteAsset.address && reference.baseAsset.decimals !== null) {
          for (const row of fills) {
            if (BigInt(row.tokenAmountRaw) === 0n) continue;
            const fill = execution(row, boundary?.occurredAt ?? new Date().toISOString(), reference.baseAsset.address, reference.baseAsset.decimals, reference.quoteAsset.address);
            this.update({ rows, fill, noTradesYet: false });
          }
        }
        this.update({ rows, ...(boundary ? { watermark: boundary.watermark, generatedAt: boundary.occurredAt, revision: boundary.revision, sequence: boundary.sequence } : {}) });
      }, marketLimits.priceIntervalMs);
    } else if (event.topic === `market.price.${this.poolAddress}`) {
      decodeContract('Price', event.payload);
      this.pendingPrice = event;
      this.scheduleReplaceableFrame();
    } else if (event.topic === `market.stats.${this.poolAddress}`) {
      const stats = decodeContract('PoolStats', event.payload);
      if (marketAddress(stats.poolAddress) !== this.poolAddress) throw new Error('Statistics belong to another pool');
      this.pendingStats = event;
      this.scheduleReplaceableFrame();
    } else throw new Error('Unexpected market event topic');
    this.topicHeads.set(event.topic, head);
  }
  private scheduleReplaceableFrame() {
    if (!this.hidden && !this.priceTimer) this.priceTimer = setTimeout(() => {
      this.priceTimer = null;
      const price = this.pendingPrice, stats = this.pendingStats;
      this.pendingPrice = null; this.pendingStats = null;
      if (!this.hidden) this.update({ ...(price ? { price: decodeContract('Price', price.payload), priceSequence: price.sequence, priceRevision: price.revision } : {}), ...(stats ? { stats: decodeContract('PoolStats', stats.payload), statsGeneratedAt: stats.occurredAt } : {}) });
    }, marketLimits.priceIntervalMs);
  }
  mergePage(rows: readonly Trade[], revision: string | null) {
    if (revision !== null && !/^[1-9][0-9]{0,77}$/.test(revision)) throw new TypeError('Invalid historical revision');
    const accepted = rows.filter(row => {
      if (marketAddress(row.poolAddress) !== this.poolAddress) throw new Error('Historical trade belongs to another pool');
      const current = this.pendingRevisions.get(tradeKey(row)) ?? this.revisions.get(tradeKey(row));
      if (current !== undefined && revision !== null && BigInt(revision) === current) {
        const previous = this.pendingFills.get(tradeKey(row)) ?? this.state.rows.find(item => tradeKey(item) === tradeKey(row));
        if (previous && canonicalContent(previous) !== canonicalContent(row)) throw new Error('Equal-revision history attribution conflict');
      }
      return current === undefined || (revision !== null && BigInt(revision) >= current);
    });
    const merged = mergeTradeHistory(this.state.rows, accepted);
    if (revision !== null) for (const row of accepted) {
      const key = tradeKey(row);
      this.revisions.set(key, BigInt(revision));
      this.pendingFills.delete(key); this.pendingRevisions.delete(key);
    }
    const retained = new Set([...merged.map(tradeKey), ...this.pendingFills.keys()]);
    for (const identity of this.revisions.keys()) if (!retained.has(identity)) this.revisions.delete(identity);
    this.update({ rows: merged });
  }
  start(signal?: AbortSignal) {
    if (signal) this.authorizationSignal = signal;
    if (this.authorizationSignal?.aborted) return Promise.resolve();
    this.hidden = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.topicHeads.size > 0 && this.state.stream !== 'idle') this.snapshotRecovery = true;
    this.clearFrames();
    if (this.shared) {
      this.detach?.();
      this.detach = subscribeMarketTopics(this.client, {
        topics: ['trades', 'price', 'stats'].map(family => 'market.' + family + '.' + this.poolAddress),
        signal: this.authorizationSignal,
        onSnapshot: snapshot => this.installSnapshot(snapshot),
        onEvent: event => this.applyEvent(event),
        onHeartbeat: () => this.update({ heartbeatAt: Date.now(), ...(this.state.stream === 'live' ? { wasLive: true } : {}) }),
        onStatus: status => this.update({ stream: status.state, circuitOpen: status.circuitOpen, sharedLineLive: isSharedMarketLineLive(this.client, applicationOrigin()), error: status.reason ?? null }),
        onError: () => this.update({ stream: 'resync-required', error: 'Market data needs a fresh snapshot' }),
      });
      return Promise.resolve();
    }
    return this.stream.start([`market.trades.${this.poolAddress}`, `market.price.${this.poolAddress}`, `market.stats.${this.poolAddress}`], this.authorizationSignal);
  }
  visibility(hidden: boolean) {
    this.hidden = hidden;
    if (hidden) { this.detach?.(); this.detach = undefined; this.clearFrames(); if (this.retryTimer) clearTimeout(this.retryTimer); this.retryTimer = null; this.stream.close(); this.update({ stream: 'stale', heartbeatAt: null }); }
    else return this.start();
  }
  status(now: number) { return freshness({ now, generatedAt: this.state.generatedAt, heartbeatAt: this.state.heartbeatAt, contiguous: this.state.stream === 'live', watermark: this.state.watermark }); }
  close() { this.detach?.(); this.detach = undefined; this.statsBase = undefined; this.overlays.clear(); this.hidden = true; this.startedTopicHandoff = false; this.refreshingFirstTrade = false; this.waitingForTopics = false; this.stream.close(); this.clearFrames(); if (this.retryTimer) clearTimeout(this.retryTimer); this.retryTimer = null; this.topicHeads.clear(); this.revisions.clear(); this.lastSnapshotGeneratedAt = null; this.snapshotRecovery = false; this.state = initialState; }
}
export function rankingWindow(snapshot: RankingSnapshot): string {
  return `Model ${snapshot.modelVersion}; computed ${snapshot.computedAt}; lookback unavailable in schema v1`;
}
