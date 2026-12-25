import { readFileSync } from 'node:fs';
import { decodeV2Contract, SdkClient, type V2ContractTypes } from '@kindle/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

const rig = vi.hoisted(() => ({ lineLive: false, subscriptions: [] as Array<Record<string, (value: any) => void>> }));
vi.mock('@/core/realtime/data-stream', async importOriginal => {
  const actual = await importOriginal<typeof import('@/core/realtime/data-stream')>();
  return {
    ...actual,
    isSharedMarketLineLive: () => rig.lineLive,
    subscribeMarketTopics: (_client: unknown, subscription: Record<string, (value: any) => void>) => {
      rig.subscriptions.push(subscription);
      return () => {};
    },
  };
});

const { MarketSession } = await import('@/page-modules/token/market-session');
const { connectionStatus } = await import('./model');
type TopicSnapshot = V2ContractTypes['TopicSnapshot'];
const wire = JSON.parse(readFileSync(new URL('../../../core/test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8')) as { snapshot: { body: V2ContractTypes['TopicSnapshotReadResponse'] } };
const snapshot = decodeV2Contract('TopicSnapshot', wire.snapshot.body.data.snapshot) as TopicSnapshot;
const pool = decodeV2Contract('PoolStats', snapshot.topics.find(topic => topic.topic.includes('.stats.'))!.payload).poolAddress;

function client() {
  return new SdkClient({ apiOrigin: 'http://localhost', identityOrigin: 'http://localhost', mediaOrigin: 'http://localhost', streamOrigin: 'ws://localhost', approvedStreamOrigins: ['ws://localhost'], production: false });
}

function word(session: InstanceType<typeof MarketSession>) {
  const state = session.getSnapshot();
  return connectionStatus({ online: true, stream: state.stream, freshness: session.status(Date.now()), wasLive: state.wasLive, sharedLineLive: state.sharedLineLive, circuitOpen: state.circuitOpen }).label;
}

function status(state: 'loading' | 'replaying' | 'live' | 'stale') {
  return { state, circuitOpen: false, authenticationRequired: false };
}

afterEach(() => {
  rig.lineLive = false;
  rig.subscriptions.length = 0;
  vi.restoreAllMocks();
});

describe('market status word', () => {
  it('firstLoadNeverSaysReconnecting', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(snapshot.generatedAt) + 1000);
    const session = new MarketSession(client(), pool, undefined, true);
    await session.start();
    const socket = rig.subscriptions[0];
    expect(word(session)).toBe('Connecting');
    socket.onStatus(status('loading'));
    expect(word(session)).toBe('Connecting');
    socket.onSnapshot(snapshot);
    expect(word(session)).toBe('Connecting');
    rig.lineLive = true;
    socket.onStatus(status('replaying'));
    expect(word(session)).toBe('Stable');
    socket.onStatus(status('live'));
    expect(word(session)).toBe('Stable');
    socket.onHeartbeat?.(undefined);
    expect(session.getSnapshot().wasLive).toBe(true);
    expect(word(session)).toBe('Stable');
    session.close();
  });

  it('lostAfterHeartbeatSaysReconnecting', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(snapshot.generatedAt) + 1000);
    const session = new MarketSession(client(), pool, undefined, true);
    await session.start();
    const socket = rig.subscriptions[0];
    rig.lineLive = true;
    socket.onSnapshot(snapshot);
    socket.onStatus(status('live'));
    socket.onHeartbeat?.(undefined);
    expect(word(session)).toBe('Stable');
    socket.onStatus(status('stale'));
    expect(word(session)).toBe('Reconnecting');
    session.close();
  });

  it('secondCoinStartsAgain', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(snapshot.generatedAt) + 1000);
    rig.lineLive = true;
    const first = new MarketSession(client(), pool, undefined, true);
    await first.start();
    const firstSocket = rig.subscriptions[0];
    firstSocket.onSnapshot(snapshot);
    firstSocket.onStatus(status('live'));
    firstSocket.onHeartbeat?.(undefined);
    first.close();
    const second = new MarketSession(client(), pool, undefined, true);
    await second.start();
    const secondSocket = rig.subscriptions[1];
    secondSocket.onStatus(status('loading'));
    expect(word(second)).toBe('Stable');
    secondSocket.onSnapshot(snapshot);
    expect(word(second)).toBe('Stable');
    second.close();
  });
});
