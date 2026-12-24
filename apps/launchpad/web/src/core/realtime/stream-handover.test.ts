import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const state = vi.hoisted(() => ({ sockets: [] as FakeSocket[], snapshots: 0 }));

type FakeSocket = { topics: string[]; subscribedTopics?: string[]; receive(value: unknown): void; send(frame: { subscriptionId: string; topics?: string[] }): void; close(): void; closed: boolean };

vi.mock('@kindle/sdk', async importOriginal => {
  const sdk = await importOriginal<typeof import('@kindle/sdk')>();
  return {
    ...sdk,
    browserStreamTransportV2: () => ({
      snapshot: async (topics: string[]) => {
        state.snapshots++;
        const entries = topics.map((topic, index) => {
          const source = fixtureSnapshot.topics.find(entry => topic.startsWith(`market.${entry.topic.split('.')[1]}.`)) ?? fixtureSnapshot.topics[0];
          const address = topic.match(/0x[0-9a-fA-F]{40}/)?.[0];
          const payload = source.topic.startsWith('market.stats.') && address ? { ...(source.payload as Record<string, unknown>), poolAddress: address } : source.payload;
          return { ...source, topic, payload, sequence: String(index + 1) };
        });
        return { ...fixtureSnapshot, topics: entries };
      },
      connect: ({ receive }: { receive(value: unknown): void }) => new Promise<{ send(frame: { subscriptionId: string }): void; close(): void }>(resolve => {
        const socket: FakeSocket & { subscriptionId?: string } = { topics: [], receive, closed: false, send: frame => { socket.subscriptionId = frame.subscriptionId; socket.subscribedTopics = frame.topics; socket.topics = currentTopics; socket.receive({ op: 'subscribed', code: null, cursor: null, snapshotUrl: null, watermark: null, topics: (frame.topics ?? currentTopics).map(topic => ({ topic, accepted: true, code: '' })), subscriptionId: frame.subscriptionId }); }, close: () => { socket.closed = true; } };
        state.sockets.push(socket); resolve(socket);
      }),
    }),
  };
});

const wire = JSON.parse(readFileSync(new URL('../test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8')) as { snapshot: { body: { data: { snapshot: V2Snapshot } } }; liveFrames: unknown[] };
const fixtureSnapshot = wire.snapshot.body.data.snapshot;
let currentTopics: string[] = [];
type V2Snapshot = { generatedAt: string; resumeCursor: string; topics: Array<{ topic: string; payload: unknown; sequence: string; revision: string; watermark: unknown }> };

function topics(count: number): string[] { return Array.from({ length: count }, (_, index) => `market.stats.0x${String(index + 1).padStart(40, '0')}`); }
function checkpoint(socket: FakeSocket): void { socket.receive({ op: 'checkpoint', phase: 'replay_complete', code: null, snapshotUrl: null, watermark: null, subscriptionId: (socket as FakeSocket & { subscriptionId?: string }).subscriptionId, cursor: `cursor-${state.sockets.indexOf(socket)}` }); }

describe('public stream handover', () => {
  beforeEach(() => { state.sockets.length = 0; state.snapshots = 0; currentTopics = []; });

  it('opens one successor for growth during startup and keeps live members live', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const statuses: string[] = [];
    const first = topics(5); currentTopics = first;
    const release = stream.subscribe({ topics: first, installSnapshot: () => {}, onEvent: () => {}, onStatus: status => statuses.push(status.state) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1));
    const firstLive = () => statuses.includes('live');
    const candles = [...first, 'market.price.0x' + 'a'.repeat(40)]; currentTopics = candles;
    stream.subscribe({ topics: candles.slice(-1), installSnapshot: () => {}, onEvent: () => {}, onStatus: status => statuses.push(status.state) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2));
    stream.subscribe({ topics: ['market.stats.0x' + 'b'.repeat(40)], installSnapshot: () => {}, onEvent: () => {}, onStatus: status => statuses.push(status.state) });
    expect(state.sockets).toHaveLength(2);
    checkpoint(state.sockets[0]); checkpoint(state.sockets[1]);
    await vi.waitFor(() => expect(statuses.filter(value => value === 'live').length).toBeGreaterThan(0));
    expect(state.sockets.filter(socket => !socket.closed)).toHaveLength(1);
    const firstLiveIndex = statuses.indexOf('live'); expect(firstLive()).toBe(true); expect(firstLiveIndex).toBeGreaterThanOrEqual(0); expect(statuses.slice(firstLiveIndex + 1)).not.toContain('loading');
    release(); stream.dispose();
  });

  it('does not replay a trade or step price and stats back during handover', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const values: unknown[] = []; const first = ['market.stats.0xce20da50f92d21d8bee497910c782e9aa25b6263']; currentTopics = first;
    const release = stream.subscribe({ topics: first, installSnapshot: snapshot => values.push(snapshot), onEvent: event => values.push(event) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    const nextTopic = topics(2)[1]; currentTopics = [...first, nextTopic];
    stream.subscribe({ topics: [nextTopic], installSnapshot: snapshot => values.push(snapshot), onEvent: event => values.push(event) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2));
    state.sockets[0].receive({ ...(wire.liveFrames[1] as Record<string, unknown>), topic: first[0] });
    checkpoint(state.sockets[1]);
    await vi.waitFor(() => expect(state.sockets[0].closed).toBe(true));
    await vi.waitFor(() => expect(values.filter(value => typeof value === 'object' && value && 'topic' in value && (value as { topic: string }).topic === first[0]).length).toBe(1));
    release(); stream.dispose();
  });

  it('does not start a connection when a member leaves, then omits it on later growth', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const first = topics(2); currentTopics = first;
    const left = stream.subscribe({ topics: [first[1]], installSnapshot: () => {}, onEvent: () => {} });
    const release = stream.subscribe({ topics: [first[0]], installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    left();
    await new Promise<void>(resolve => queueMicrotask(resolve));
    expect(state.sockets).toHaveLength(1);
    currentTopics = [first[0], topics(3)[2]];
    stream.subscribe({ topics: [topics(3)[2]], installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2));
    expect(state.sockets[1].subscribedTopics).not.toContain(first[1]);
    release();
    stream.dispose();
  });

  it('keeps members live when the successor is still replaying', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const statuses: string[] = []; const release = stream.subscribe({ topics: topics(1), installSnapshot: () => {}, onEvent: () => {}, onStatus: status => statuses.push(status.state) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    stream.subscribe({ topics: topics(2).slice(1), installSnapshot: () => {}, onEvent: () => {}, onStatus: status => statuses.push(status.state) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2));
    expect(statuses).toContain('live'); expect(statuses).toContain('loading'); release(); stream.dispose();
  });

  it('closes both sockets on dispose during a move', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const release = stream.subscribe({ topics: topics(1), installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    stream.subscribe({ topics: topics(2).slice(1), installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2)); stream.dispose();
    expect(state.sockets.every(socket => socket.closed)).toBe(true); release();
  });

  it('does not reject a twenty-topic wanted union after joins and leaves', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const all = topics(20); const left = stream.subscribe({ topics: all.slice(0, 10), installSnapshot: () => {}, onEvent: () => {} });
    const right = stream.subscribe({ topics: all.slice(10), installSnapshot: () => {}, onEvent: () => {} }); left();
    expect(() => stream.subscribe({ topics: all.slice(0, 10), installSnapshot: () => {}, onEvent: () => {} })).not.toThrow(); right(); stream.dispose();
  });

  it('installs one snapshot for each subscriber sharing a topic', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const first: unknown[] = []; const second: unknown[] = []; const release = stream.subscribe({ topics: topics(1), installSnapshot: value => first.push(value), onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    const release2 = stream.subscribe({ topics: topics(1), installSnapshot: value => second.push(value), onEvent: () => {} });
    expect(first).toHaveLength(1); expect(second).toHaveLength(1); release2(); release(); stream.dispose();
  });

  it('logout closes the active connection and leaves no reusable members', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    stream.subscribe({ topics: topics(1), installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); stream.logout(); expect(state.sockets[0].closed).toBe(true); expect(stream.subscriptionCount).toBe(0); stream.dispose();
  });

  it('drops an older frame that arrives after a newer successor frame', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const topic = topics(1)[0], values: string[] = [], release = stream.subscribe({ topics: [topic], installSnapshot: () => {}, onEvent: event => values.push(`${event.topic}:${event.sequence}`) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    currentTopics = [topic, topics(2)[1]]; stream.subscribe({ topics: [topics(2)[1]], installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2));
    const frame = { ...(wire.liveFrames[1] as Record<string, unknown>), topic, sequence: '2', revision: '2' };
    state.sockets[1].receive(frame); state.sockets[0].receive({ ...frame, sequence: '1', revision: '1' }); checkpoint(state.sockets[1]);
    await new Promise(resolve => setTimeout(resolve, 30)); expect(values.filter(value => value.endsWith(':1'))).toHaveLength(0); release(); stream.dispose();
  });

  it('closes the old pair when visibility restoration replaces it', async () => {
    const listeners = new Map<string, () => void>(); vi.stubGlobal('document', { hidden: false, visibilityState: 'visible', addEventListener: (name: string, fn: () => void) => listeners.set(name, fn), removeEventListener: () => {} });
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const release = stream.subscribe({ topics: topics(1), installSnapshot: () => {}, onEvent: () => {} }); await vi.waitFor(() => expect(state.sockets).toHaveLength(1));
    listeners.get('visibilitychange')!(); await vi.waitFor(() => expect(state.sockets[0].closed).toBe(true)); release(); stream.dispose(); vi.unstubAllGlobals();
  });

  it('retry reaches the successor while a move is in progress', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const { ReconnectingStream } = await import('@kindle/sdk'); const retry = vi.spyOn(ReconnectingStream.prototype, 'retry').mockResolvedValue();
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const release = stream.subscribe({ topics: topics(1), installSnapshot: () => {}, onEvent: () => {} }); await vi.waitFor(() => expect(state.sockets).toHaveLength(1)); checkpoint(state.sockets[0]);
    stream.subscribe({ topics: topics(2).slice(1), installSnapshot: () => {}, onEvent: () => {} }); await vi.waitFor(() => expect(state.sockets).toHaveLength(2)); await stream.retry(); expect(retry).toHaveBeenCalled();
    retry.mockRestore(); release(); stream.dispose();
  });

  it('stops held successor events when the last member leaves during the first event', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, false, '');
    const topic = topics(1)[0];
    let release = () => {};
    const events: string[] = [];
    currentTopics = [topic];
    release = stream.subscribe({ topics: [topic], installSnapshot: () => {}, onEvent: event => { events.push(event.sequence); release(); } });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1));
    checkpoint(state.sockets[0]);
    const next = topics(2)[1];
    currentTopics = [topic, next];
    stream.subscribe({ topics: [next], installSnapshot: () => {}, onEvent: () => {} });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(2));
    const frame = { ...(wire.liveFrames[1] as Record<string, unknown>), topic, sequence: '2', revision: '2' };
    state.sockets[1].receive(frame);
    state.sockets[1].receive({ ...frame, sequence: '3', revision: '3' });
    checkpoint(state.sockets[1]);
    await vi.waitFor(() => expect(events).toEqual(['2']));
    expect(events).not.toContain('3');
    stream.dispose();
  });

  it('cancels the authenticated frame buffer when topics change', async () => {
    const { CanonicalDataStream } = await import('./data-stream');
    const stream = new CanonicalDataStream({} as never, { applicationOrigin: 'http://test', snapshotPath: '/v2/snapshots' }, true, 'subject-1');
    const topic = topics(1)[0];
    const values: string[] = [];
    const release = stream.subscribe({ topics: [topic], installSnapshot: () => {}, onEvent: event => values.push(event.sequence) });
    await vi.waitFor(() => expect(state.sockets).toHaveLength(1));
    checkpoint(state.sockets[0]);
    const frame = { ...(wire.liveFrames[1] as Record<string, unknown>), topic, sequence: '2', revision: '2' };
    state.sockets[0].receive(frame);
    stream.subscribe({ topics: [topics(2)[1]], installSnapshot: () => {}, onEvent: () => {} });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(values).toEqual([]);
    release();
    stream.dispose();
  });
});
