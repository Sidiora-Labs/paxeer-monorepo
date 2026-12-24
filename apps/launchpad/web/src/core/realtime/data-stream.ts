import { observeMarketPayload } from '@/core/market/live-fill';
/**
 * Public market data stream: core/api `GET /v2/snapshots` + WS `/v2/stream`
 * (api-sockets role). One shared, reference-counted connection per SdkClient
 * multiplexes every consumer's topics (CanonicalDataStream below):
 *
 *   market.trades.<pool>   Trade           (MarketTradesEvent)
 *   market.stats.<pool>    PoolStats       (StatsEvent)
 *   market.price.<pool>    Price           (MarketPriceEvent)
 *   market.rankings.<cat>  RankingSnapshot (RankingEvent, replace: true)
 *
 * On every (re)connect the union of topics is snapshotted, installed into each
 * member, then the socket resumes from the snapshot's cursor. Public topic
 * changes open a next connection beside the running one and move over at live;
 * the running connection remains authoritative until that move is complete.
 * The SDK transport pings every 4 s so heartbeats prove liveness on idle topics.
 * A connection
 * carries at most 20 topics (core/api broker.CanonicalTopics); exceeding the
 * union raises TopicConnectionPolicyError rather than silently dropping one.
 * The legacy hub (`/ws`, `{type:"subscribe",channels,pools}`) is dev-only in
 * production and is not used by any page.
 */
import type { SdkClient as MarketClient } from '@kindle/sdk';

/** Ranking categories core/api accepts on public market.rankings topics (shared/auth ValidateStreamBinding). */
export const RANKING_CATEGORIES = ['trending', 'breakout', 'volume', 'gainers', 'losers', 'movers', 'unusual', 'new'] as const;
export type MarketRankingCategory = (typeof RANKING_CATEGORIES)[number];
export function isRankingCategory(value: string): value is MarketRankingCategory {
  return (RANKING_CATEGORIES as readonly string[]).includes(value);
}
/** Per-pool public topic families. */
export type MarketPoolFamily = 'trades' | 'stats' | 'price';

function poolKey(pool: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(pool)) throw new TypeError('Invalid pool address');
  return pool.toLowerCase();
}

/** Canonical v2 public market topic names. */
export const marketTopics = Object.freeze({
  pool: (family: MarketPoolFamily, pool: string) => `market.${family}.${poolKey(pool)}`,
  trades: (pool: string) => `market.trades.${poolKey(pool)}`,
  stats: (pool: string) => `market.stats.${poolKey(pool)}`,
  price: (pool: string) => `market.price.${poolKey(pool)}`,
  rankings: (category: MarketRankingCategory) => {
    if (!isRankingCategory(category)) throw new TypeError('Unknown ranking category');
    return `market.rankings.${category}`;
  },
});

/** Public snapshot route paired with WS /v2/stream. */
export const PUBLIC_SNAPSHOT_PATH = '/v2/snapshots';

export interface MarketTopicSubscription {
  topics: string[];
  /** Maximum shared union this member can occupy. Defaults to the server limit. */
  unionLimit?: number;
  /** Topic snapshot installed on every (re)connect, filtered to this subscription's topics. Must commit synchronously. */
  onSnapshot?(snapshot: V2TopicSnapshot): void;
  onEvent(event: V2StreamEvent): void;
  onHeartbeat?(): void;
  onStatus?(status: ReconnectStatus): void;
  onError?(error: unknown): void;
  signal?: AbortSignal;
}

/**
 * Join the shared public stream for `client`. Returns a release function; the
 * connection closes when its last subscriber releases. No-op without a
 * WebSocket or an application origin (SSR).
 */
export function subscribeMarketTopics(client: MarketClient, subscription: MarketTopicSubscription, applicationOrigin?: string): () => void {
  const origin = applicationOrigin ?? (typeof window !== 'undefined' && window.location ? window.location.origin : null);
  if (!origin || typeof WebSocket === 'undefined' || subscription.signal?.aborted || subscription.topics.length === 0) return () => {};
  const { stream, release } = acquireCanonicalDataStream(client, { applicationOrigin: origin, snapshotPath: PUBLIC_SNAPSHOT_PATH }, false, '');
  let detach: () => void;
  try {
    detach = stream.subscribe({
      topics: subscription.topics,
      unionLimit: subscription.unionLimit,
      installSnapshot: snapshot => { subscription.onSnapshot?.(snapshot); },
      onEvent: event => subscription.onEvent(event),
      onHeartbeat: subscription.onHeartbeat,
      onStatus: status => subscription.onStatus?.(status),
      onError: error => subscription.onError?.(error),
      signal: subscription.signal,
    });
  } catch (error) { release(); throw error; }
  let released = false;
  return () => { if (released) return; released = true; detach(); release(); };
}

import { RafScheduler, CoalescingBuffer } from './raf-batch';
import { SnapshotStreamV2, type V2StreamEvent, type V2TopicSnapshot } from '@kindle/sdk';
import { ReconnectingStream, type ReconnectStatus } from '@kindle/sdk';
import { browserStreamTransportV2, type BrowserStreamV2Scope } from '@kindle/sdk';
import { SdkClient, decodeV2Contract } from '@kindle/sdk';
import { beforeFirstFrameTransport } from './topic-snapshot';
export class TopicConnectionPolicyError extends Error { readonly code = 'TOPIC_CONNECTION_POLICY_REQUIRED'; }
export interface CanonicalSubscription {
  topics: string[];
  /** Maximum shared union this member can occupy. Defaults to the server limit. */
  unionLimit?: number;
  installSnapshot(snapshot: V2TopicSnapshot): void;
  onEvent(event: V2StreamEvent): void;
  onHeartbeat?(): void;
  onStatus?(status: ReconnectStatus): void;
  onError?(error: unknown): void;
  signal?: AbortSignal;
}

type StreamPair = {
  stream: SnapshotStreamV2;
  reconnect: ReconnectingStream;
  topics: string[];
  pending: boolean;
  snapshot?: V2TopicSnapshot;
  events: V2StreamEvent[];
  failed: boolean;
  unobserve?: () => void;
  silent?: boolean;
};

export class CanonicalDataStream {
  private readonly members = new Map<symbol, CanonicalSubscription>();
  private readonly detachMembers = new Map<symbol, () => void>();
  private generation = 0;
  private disposed = false;
  private readonly unready = new Set<CanonicalSubscription>();
  private readonly snapshotRejected = new Set<CanonicalSubscription>();
  private readonly scheduler = new RafScheduler();
  private readonly replaceable = new CoalescingBuffer<V2StreamEvent>({ maxSize: 5000 });
  private union: string[] = [];
  private activeTopics: string[] = [];
  private activePair: StreamPair | undefined;
  private nextPair: StreamPair | undefined;
  private syncQueued = false;
  private keepAliveTimer: ReturnType<typeof setTimeout> | null = null;
  private idleSince: number | null = null;
  private owners = 0;
  private readonly onIdle?: () => void;
  private authorization = '';
  private readonly nativeTransport: ReturnType<typeof beforeFirstFrameTransport>;
  private readonly snapshots = new Map<string, V2TopicSnapshot['topics'][number]>();
  private lastSnapshot: V2TopicSnapshot | undefined;
  private activeHasSnapshot = false;
  private activeFailed = false;
  constructor(client: SdkClient, scope: BrowserStreamV2Scope, readonly authenticated: boolean, authorizationScope: string, onIdle?: () => void) {
    if (authenticated && !authorizationScope) throw new TypeError('Subject and permission scope required');
    this.authorization = authorizationScope;
    this.onIdle = onIdle;
    this.nativeTransport = beforeFirstFrameTransport(browserStreamTransportV2(client, scope, authenticated), undefined, !authenticated);
    if (authenticated) {
      this.activePair = this.createPair([], false);
      this.observePair(this.activePair);
    }
    if (!authenticated && typeof document !== 'undefined') document.addEventListener('visibilitychange', this.visibility);
  }

  private report(member: CanonicalSubscription, error: unknown): void {
    try { member.onError?.(error); } catch {}
  }

  private createPair(topics: string[], pending: boolean): StreamPair {
    const transport = {
      ...this.nativeTransport,
      connect: (input: Parameters<typeof this.nativeTransport.connect>[0]) => this.nativeTransport.connect({
        ...input,
        receive: frame => {
          input.receive(frame);
          if (
            !input.signal.aborted &&
            pair.stream.state === 'live' &&
            frame &&
            typeof frame === 'object' &&
            'op' in frame &&
            (frame.op === 'heartbeat' || frame.op === 'checkpoint')
          ) {
            for (const member of this.members.values()) member.onHeartbeat?.();
          }
        },
      }),
    };
    const stream = new SnapshotStreamV2({
      transport,
      installSnapshot: snapshot => {
        // A successor holds its snapshot until the move makes it authoritative.
        if (pair.pending) {
          pair.snapshot = snapshot;
          return;
        }
        this.installActiveSnapshot(snapshot);
      },
      applyEvent: () => {},
      onEvent: event => this.handlePairEvent(pair, event),
    });
    const reconnect = new ReconnectingStream(stream, this.authenticated);
    const pair: StreamPair = { stream, reconnect, topics: [...topics], pending, events: [], failed: false };
    return pair;
  }

  private observePair(pair: StreamPair): void {
    pair.unobserve = pair.reconnect.observe(status => this.handlePairStatus(pair, status));
  }

  private discardPair(pair: StreamPair | undefined): void {
    if (!pair) return;
    pair.silent = true;
    pair.unobserve?.();
    pair.reconnect.dispose();
  }

  private resetConnectionState(): void {
    if (this.keepAliveTimer !== null) {
      clearTimeout(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    this.idleSince = null;
    this.scheduler.cancel();
    this.replaceable.clear();
    this.snapshots.clear();
    this.lastSnapshot = undefined;
    this.activeTopics = [];
    this.activeHasSnapshot = false;
    this.activeFailed = false;
    this.activePair = this.authenticated ? this.activePair : undefined;
    this.nextPair = undefined;
  }

  private closeIdlePublicConnection = () => {
    this.keepAliveTimer = null;
    if (this.disposed || this.authenticated || this.members.size > 0 || this.owners > 0) return;
    this.activePair?.reconnect.stop();
    this.nextPair?.reconnect.stop();
    this.dispose();
    this.onIdle?.();
  };

  private scheduleIdleClose(): void {
    if (this.authenticated || this.members.size > 0 || this.owners > 0 || this.keepAliveTimer !== null || this.idleSince === null) return;
    this.keepAliveTimer = setTimeout(this.closeIdlePublicConnection, Math.max(0, 2000 - (Date.now() - this.idleSince)));
  }

  retainOwner(): void {
    if (this.disposed) throw new Error('STREAM_DISPOSED');
    this.owners++;
    if (this.keepAliveTimer !== null) { clearTimeout(this.keepAliveTimer); this.keepAliveTimer = null; }
  }

  releaseOwner(): void {
    if (this.owners === 0) return;
    this.owners--;
    this.scheduleIdleClose();
  }

  private acceptMemberSnapshot(member: CanonicalSubscription, snapshot: V2TopicSnapshot): boolean {
    try {
      this.installMemberSnapshot(member, snapshot);
      this.unready.delete(member);
      this.snapshotRejected.delete(member);
      return true;
    } catch (error) {
      if (!this.membersHas(member)) return false;
      this.unready.add(member);
      this.snapshotRejected.add(member);
      this.report(member, error);
      return false;
    }
  }

  private installActiveSnapshot(snapshot: V2TopicSnapshot): void {
    const generation = this.generation;
    this.scheduler.cancel();
    this.replaceable.clear();
    this.snapshots.clear();
    for (const topic of snapshot.topics) {
      this.snapshots.set(topic.topic, topic);
    }
    this.lastSnapshot = { ...snapshot, topics: [...snapshot.topics] };
    this.activeHasSnapshot = true;
    for (const member of [...this.members.values()]) {
      if (generation !== this.generation) return;
      if (!this.membersHas(member)) continue;
      // Waiting members need the connection that carries their topics.
      if (this.isWaiting(member)) continue;
      this.acceptMemberSnapshot(member, {
        ...snapshot,
        topics: snapshot.topics.filter(topic => member.topics.includes(topic.topic)),
      });
      if (generation !== this.generation) return;
    }
  }

  private fanout(value: V2StreamEvent): void {
    const generation = this.generation;
    for (const member of [...this.members.values()]) if (generation === this.generation && this.membersHas(member) && !this.unready.has(member) && member.topics.includes(value.topic)) {
      try { member.onEvent(structuredClone(value)); } catch (error) { this.report(member, error); }
    }
  }

  private handlePairEvent(pair: StreamPair, event: V2StreamEvent): void {
    if (pair.pending) { pair.events.push(event); return; }
    const previous = this.snapshots.get(event.topic);
    if (previous && BigInt(event.sequence) <= BigInt(previous.sequence)) return;
    const entry = { topic: event.topic, payload: event.payload, sequence: event.sequence, revision: event.revision, watermark: event.watermark };
    this.snapshots.set(event.topic, entry);
    observeMarketPayload(event.topic, event.payload);
    const deliver = (value: V2StreamEvent) => this.fanout(value);
    if (/^(?:market\.(?:candles|price|stats)\.|private\.portfolio\.)/.test(event.topic)) {
      const key = event.topic.startsWith('market.candles.') ? `${event.topic}:${decodeV2Contract('Candle', event.payload).start}` : event.topic;
      if (this.replaceable.set(key, event) !== null) { this.replaceable.clear(); this.scheduler.cancel(); pair.stream.requestResync('UI_STATE_BUFFER_OVERFLOW'); return; }
      this.scheduler.schedule(() => { for (const value of this.replaceable.drain()) deliver(value); });
    } else deliver(event);
  }

  private handlePairStatus(pair: StreamPair, status: ReconnectStatus): void {
    if (pair.silent) return;
    // A public line with no members is retained as a handover cache. If it drops during that pause,
    // leave it closed so the next member starts from a fresh snapshot instead of reconnecting unseen.
    if (!this.authenticated && this.members.size === 0 && this.idleSince !== null && pair === this.activePair && status.state !== 'live') {
      this.activeFailed = true;
      pair.reconnect.stop();
      return;
    }
    if (pair.pending) {
      if (status.state === 'loading') {
        pair.snapshot = undefined;
        pair.events = [];
        pair.failed = false;
      }
      // Running status reaches ready members. Successor status reaches waiting members, and everyone after running fails.
      if (status.circuitOpen || ['stale', 'resync-required', 'closed'].includes(status.state)) {
        pair.failed = true;
        if (this.activeFailed) this.notifyStatus(status);
        this.notifyWaiting(status);
      } else if (status.state === 'live') {
        this.promote(pair);
      } else if (this.activeFailed) {
        this.notifyStatus(status);
        this.notifyWaiting(status);
      }
      return;
    }
    if (pair !== this.activePair) return;
    if (status.state === 'live') {
      this.activeFailed = false;
    }
    if (
      this.nextPair &&
      status.state !== 'live' &&
      status.state !== 'idle' &&
      status.state !== 'loading' &&
      status.state !== 'replaying'
    ) {
      if (!this.activeFailed) {
        this.activeFailed = true;
        this.notifyStatus(status);
        pair.reconnect.stop();
      }
      return;
    }
    if (['stale', 'resync-required', 'closed'].includes(status.state)) {
      this.activeFailed = true;
    }
    this.notifyStatus(status);
  }

  private notifyWaiting(status: ReconnectStatus): void {
    const generation = this.generation;
    // Successor status belongs only to members still waiting for a topic.
    for (const member of [...this.members.values()]) {
      if (generation !== this.generation) return;
      if (!this.membersHas(member) || !this.isWaiting(member)) continue;
      try {
        member.onStatus?.({ ...status });
      } catch (error) {
        this.report(member, error);
      }
    }
  }

  private notifyStatus(status: ReconnectStatus): void {
    const generation = this.generation;
    for (const member of [...this.members.values()]) {
      if (generation !== this.generation) return;
      if (!this.membersHas(member) || this.isWaiting(member)) continue;
      const reported: ReconnectStatus = this.snapshotRejected.has(member)
        ? { ...status, state: 'resync-required', reason: 'CONSUMER_SNAPSHOT_REJECTED' }
        : { ...status };
      try {
        member.onStatus?.(reported);
      } catch (error) {
        this.report(member, error);
      }
    }
  }

  private membersHas(member: CanonicalSubscription): boolean {
    for (const current of this.members.values()) {
      if (current === member) return true;
    }
    return false;
  }

  private isWaiting(member: CanonicalSubscription): boolean {
    // A rejected snapshot leaves a member unready while its topics are still active.
    return member.topics.some(topic => !this.activeTopics.includes(topic));
  }

  private promote(next: StreamPair): void {
    if (this.disposed || this.nextPair !== next) return;
    // Move in one synchronous step after the successor reaches live.
    const generation = this.generation;
    const old = this.activePair;
    const oldLive =
      !!old &&
      !this.activeFailed &&
      old.reconnect.status.state === 'live' &&
      this.activeHasSnapshot;
    const oldStates = new Map(this.snapshots);
    // Drain queued events before changing authority so the old connection keeps arrival order.
    this.scheduler.cancel();
    const buffered = this.replaceable.drain();
    this.discardPair(old);
    this.activePair = next;
    this.nextPair = undefined;
    next.pending = false;
    this.activeTopics = [...next.topics];
    for (const value of buffered) {
      if (generation !== this.generation) return;
      this.fanout(value);
      if (generation !== this.generation) return;
    }
    const snapshot = next.snapshot;
    const start = (snapshot?.topics ?? []).map(topic => {
      const oldTopic = oldLive ? oldStates.get(topic.topic) : undefined;
      // When both snapshots have a topic, keep the newer entry and never move backward.
      return oldTopic && BigInt(oldTopic.sequence) > BigInt(topic.sequence) ? oldTopic : topic;
    });
    this.snapshots.clear();
    for (const topic of start) {
      this.snapshots.set(topic.topic, topic);
    }
    this.lastSnapshot = snapshot ? { ...snapshot, topics: start } : undefined;
    this.activeHasSnapshot = !!snapshot;
    this.activeFailed = false;
    for (const member of [...this.members.values()]) {
      if (generation !== this.generation || !this.lastSnapshot) return;
      if (!this.membersHas(member)) continue;
      if (this.isWaiting(member)) continue;
      const ahead = member.topics.some(topic => {
        const incoming = snapshot?.topics.find(entry => entry.topic === topic);
        const previous = oldStates.get(topic);
        return incoming && (!previous || BigInt(incoming.sequence) > BigInt(previous.sequence));
      });
      const whole = !oldLive || this.unready.has(member) || ahead;
      if (!whole) continue;
      this.acceptMemberSnapshot(member, {
        ...this.lastSnapshot,
        topics: this.lastSnapshot.topics.filter(topic => member.topics.includes(topic.topic)),
      });
      if (generation !== this.generation) return;
    }
    // Replay can overlap the merged snapshot, so compare every held event again before delivering it.
    for (const event of next.events) {
      if (generation !== this.generation) return;
      const current = this.snapshots.get(event.topic);
      if (current && BigInt(event.sequence) <= BigInt(current.sequence)) continue;
      this.snapshots.set(event.topic, {
        topic: event.topic,
        payload: event.payload,
        sequence: event.sequence,
        revision: event.revision,
        watermark: event.watermark,
      });
      observeMarketPayload(event.topic, event.payload);
      this.fanout(event);
      if (generation !== this.generation) return;
    }
    this.notifyStatus({ state: 'live', circuitOpen: false, authenticationRequired: false });
    if (JSON.stringify(this.union) !== JSON.stringify(this.activeTopics)) {
      this.ensurePublicConnection(this.union);
    }
  }

  subscribe(subscription: CanonicalSubscription): () => void {
    if (this.disposed) throw new Error('STREAM_DISPOSED');
    if (this.authenticated && !this.authorization) throw new Error('AUTH_REQUIRED');
    const limit = subscription.unionLimit ?? 20;
    const wanted = [...this.members.values()].flatMap(member => member.topics);
    const topics = [...new Set([...wanted, ...subscription.topics])].sort();
    if (topics.length > limit) throw new TopicConnectionPolicyError(`more than ${limit} topics requires an explicit separate connection`);
    decodeV2Contract('Subscribe', { op: 'subscribe', subscriptionId: 'browser-topic-policy', topics: subscription.topics, afterCursor: null });
    subscription.signal?.throwIfAborted();
    const member: CanonicalSubscription = { ...subscription, topics: [...subscription.topics] };
    const id = Symbol();
    this.members.set(id, member);
    if (this.members.size === 1) {
      this.idleSince = null;
      if (this.keepAliveTimer !== null) {
        clearTimeout(this.keepAliveTimer);
        this.keepAliveTimer = null;
      }
    }
    let disposed = false;
    const release = () => {
      if (disposed) return;
      disposed = true;
      member.signal?.removeEventListener('abort', release);
      this.detachMembers.delete(id);
      this.members.delete(id);
      this.unready.delete(member);
      this.snapshotRejected.delete(member);
      if (this.members.size === 0) this.generation++;
      this.sync();
    };
    this.detachMembers.set(id, () => {
      disposed = true;
      member.signal?.removeEventListener('abort', release);
    });
    member.signal?.addEventListener('abort', release, { once: true });
    if (member.signal?.aborted) {
      release();
      return release;
    }
    if (!this.activeFailed && this.lastSnapshot && member.topics.every(topic => this.snapshots.has(topic)) && member.topics.every(topic => this.activeTopics.includes(topic))) {
      this.acceptMemberSnapshot(member, { ...this.lastSnapshot, topics: member.topics.map(topic => this.snapshots.get(topic)!) });
    } else {
      this.unready.add(member);
    }
    if (!this.members.has(id)) return release;
    try {
      if (this.members.has(id)) {
        const selected = this.activeFailed && this.nextPair ? this.nextPair : this.activePair;
        const status = selected?.reconnect.status ?? { state: 'idle', circuitOpen: false, authenticationRequired: false };
        const waiting = member.topics.some(topic => !this.activeTopics.includes(topic));
        member.onStatus?.(this.authenticated || !waiting ? { ...status } : { ...status, state: 'loading' });
      }
    } catch (error) {
      this.report(member, error);
    }
    this.sync();
    return release;
  }
  private installMemberSnapshot(member: CanonicalSubscription, snapshot: V2TopicSnapshot): void {
    const installed: unknown = member.installSnapshot(structuredClone(snapshot));
    if (installed && typeof installed === 'object' && 'then' in installed) throw new TypeError('Consumer snapshot must commit synchronously');
  }
  private visibility = () => {
    if (document.hidden) {
      this.activePair?.reconnect.stop();
      this.nextPair?.reconnect.stop();
      this.resetConnectionState();
      return;
    }
    if (!this.union.length || this.activePair || this.nextPair) return;
    this.ensurePublicConnection(this.union);
  };
  private sync() {
    const topics = [...new Set([...this.members.values()].flatMap(member => member.topics))].sort();
    if (topics.length === 0) {
      this.union = [];
      if (this.authenticated || (!this.activePair && !this.nextPair)) {
        this.activePair?.reconnect.stop();
        this.nextPair?.reconnect.stop();
        this.resetConnectionState();
        return;
      }
      if (this.idleSince === null) this.idleSince = Date.now();
      this.scheduleIdleClose();
      return;
    }
    if (JSON.stringify(topics) === JSON.stringify(this.union)) return;
    this.union = topics;
    if (this.authenticated) {
      this.scheduler.cancel();
      this.replaceable.clear();
    }
    if (this.nextPair && (
      this.nextPair.failed ||
      !this.nextPair.topics.some(topic => topics.includes(topic))
    )) {
      this.discardPair(this.nextPair);
      this.nextPair = undefined;
    }
    if (this.syncQueued) return;
    this.syncQueued = true;
    queueMicrotask(() => {
      this.syncQueued = false;
      if (
        !this.disposed &&
        this.union.length > 0 &&
        (this.authenticated || typeof document === 'undefined' || !document.hidden)
      ) {
        if (this.authenticated && this.activePair) {
          this.activeTopics = this.union;
          void this.activePair.reconnect.start(this.union);
        } else {
          this.ensurePublicConnection(this.union);
        }
      }
    });
  }
  private ensurePublicConnection(topics: string[]): void {
    if (this.disposed || !topics.length) return;
    if (!this.activePair) {
      const pair = this.createPair(topics, false);
      this.activePair = pair;
      this.activeTopics = [...topics];
      void pair.reconnect.start(topics);
      this.observePair(pair);
      return;
    }
    const grows = topics.some(topic => !this.activeTopics.includes(topic));
    if (!this.activeFailed && !grows) return;
    // Keep a successor that still supplies a wanted topic so an in-flight handover is not interrupted.
    if (this.nextPair && !this.nextPair.failed && this.nextPair.topics.some(topic => topics.includes(topic))) return;
    this.discardPair(this.nextPair);
    const pair = this.createPair(topics, true);
    this.nextPair = pair;
    void pair.reconnect.start(topics);
    // Observe after starting so the observer retains the initial loading state.
    this.observePair(pair);
  }

  private clearMembers(): void {
    for (const detach of this.detachMembers.values()) detach();
    this.detachMembers.clear();
    this.members.clear();
  }

  private clearMemberState(): void {
    this.clearMembers();
    this.union = [];
    this.unready.clear();
    this.snapshotRejected.clear();
  }

  setAuthorizationScope(scope: string): void {
    if (scope === this.authorization) return;
    this.generation++;
    this.authorization = scope;
    this.clearMemberState();
    this.activePair?.reconnect.logout();
    this.nextPair?.reconnect.logout();
    this.resetConnectionState();
  }
  retry(): Promise<void> {
    const pair = this.nextPair ?? this.activePair;
    return pair ? pair.reconnect.retry() : Promise.resolve();
  }
  logout(): void {
    this.generation++;
    this.authorization = '';
    this.clearMemberState();
    this.activePair?.reconnect.logout();
    this.nextPair?.reconnect.logout();
    this.resetConnectionState();
  }

  dispose(): void {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibility);
    this.disposed = true;
    this.generation++;
    this.clearMemberState();
    this.activePair?.reconnect.dispose();
    this.nextPair?.reconnect.dispose();
    this.resetConnectionState();
  }
  get subscriptionCount(): number { return this.members.size; }
  get topicCount(): number { return this.union.length; }
  get status(): ReconnectStatus {
    const pair = this.activeFailed && this.nextPair ? this.nextPair : this.activePair;
    return pair?.reconnect.status ?? { state: 'idle', circuitOpen: false, authenticationRequired: false };
  }
}

const canonicalConnections = new WeakMap<SdkClient, Map<string, { stream: CanonicalDataStream; owners: number }>>();
export function acquireCanonicalDataStream(client: SdkClient, scope: BrowserStreamV2Scope, authenticated: boolean, authorizationScope: string): { stream: CanonicalDataStream; release(): void } {
  let connections = canonicalConnections.get(client);
  if (!connections) { connections = new Map(); canonicalConnections.set(client, connections); }
  const key = JSON.stringify([scope.applicationOrigin, scope.snapshotPath, authenticated, authorizationScope]);
  let entry = connections.get(key);
  if (!entry) {
    entry = { stream: new CanonicalDataStream(client, scope, authenticated, authorizationScope, () => connections!.delete(key)), owners: 0 };
    connections.set(key, entry);
  }
  entry.owners++;
  entry.stream.retainOwner();
  const owned = entry; let released = false;
  return { stream: owned.stream, release() { if (released) return; released = true; owned.owners--; if (authenticated && owned.owners === 0) { owned.stream.dispose(); connections!.delete(key); } else owned.stream.releaseOwner(); } };
}
