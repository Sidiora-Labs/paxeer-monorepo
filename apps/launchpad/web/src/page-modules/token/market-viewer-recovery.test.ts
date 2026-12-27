import { readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { decodeV2Contract, SdkClient, type StreamTransportV2, type V2ContractTypes } from '@kindle/sdk';
import { afterEach, expect, test, vi } from 'vitest';
import { MarketSession } from './market-session';
import { installListFrame } from '@/core/market/stream-list';
import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

type Snapshot = V2ContractTypes['TopicSnapshot'];
type Channel = Parameters<StreamTransportV2['connect']>[0];
const wire = JSON.parse(readFileSync(new URL('../../core/test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8')) as { snapshot: { body: V2ContractTypes['TopicSnapshotReadResponse'] } };
const base = decodeV2Contract('TopicSnapshot', wire.snapshot.body.data.snapshot);
const pool = base.topics.find(item => item.topic.startsWith('market.stats.'))!.topic.split('.').at(-1)!;

function changedSnapshot(revision: string, generatedAt: string, baseSnapshot = base): Snapshot {
  return decodeV2Contract('TopicSnapshot', {
    ...baseSnapshot,
    generatedAt,
    topics: baseSnapshot.topics.map(entry => {
      if (!entry.topic.startsWith('market.price.') && !entry.topic.startsWith('market.stats.')) return entry;
      const payload = entry.topic.startsWith('market.stats.')
        ? { ...decodeV2Contract('PoolStats', entry.payload), windowEnd: generatedAt }
        : { ...decodeV2Contract('Price', entry.payload), source: { ...decodeV2Contract('Price', entry.payload).source, observedAt: generatedAt } };
      return { ...entry, revision, payload, watermark: { ...entry.watermark!, observedAt: generatedAt } };
    }),
  });
}

function transport(read: (call: number) => Snapshot) {
  let calls = 0;
  const channels: Channel[] = [];
  const subscriptions: V2ContractTypes['Subscribe'][] = [];
  const value: StreamTransportV2 = {
    snapshot: async () => read(++calls),
    connect: async input => {
      channels.push(input);
      return { send: frame => subscriptions.push(frame), close: () => {} };
    },
  };
  return {
    value,
    connectLive() {
      const channel = channels.at(-1)!;
      const subscription = subscriptions.at(-1)!;
      channel.receive(decodeV2Contract('StreamControl', { op: 'subscribed', subscriptionId: subscription.subscriptionId, cursor: null, code: null, snapshotUrl: null, watermark: null }));
      channel.receive(decodeV2Contract('StreamControl', { op: 'checkpoint', subscriptionId: subscription.subscriptionId, cursor: 'cursor-next', code: null, snapshotUrl: null, watermark: null }));
    },
    disconnect() { channels.at(-1)!.disconnected(); },
    get calls() { return calls; },
    get channels() { return channels; },
  };
}

function client() { return new SdkClient({ apiOrigin: 'http://localhost', identityOrigin: 'http://localhost', mediaOrigin: 'http://localhost', streamOrigin: 'ws://localhost', approvedStreamOrigins: ['ws://localhost'], production: false }); }
async function settle(ms: number) { await vi.advanceTimersByTimeAsync(ms); await pause(0); }

afterEach(() => { vi.useRealTimers(); });

test('viewer recovery cases print state after ten seconds on the baseline', async () => {
  vi.useFakeTimers();
  for (const [name, second] of [
    ['equal figures with newer times', changedSnapshot('2', '2026-10-13T10:00:00.000Z')],
    ['lower revision with figures of six', changedSnapshot('1', '2026-10-13T10:01:00.000Z')],
  ] as const) {
    const rig = transport(call => call === 1 ? base : second);
    const session = new MarketSession(client(), pool, rig.value);
    try {
      await session.start(); rig.connectLive(); rig.disconnect(); await settle(10000);
      if (rig.calls > 1) rig.connectLive();
      console.log(JSON.stringify({ case: name, calls: rig.calls, state: session.getSnapshot().stream, error: session.getSnapshot().error, priceRevision: session.getSnapshot().priceRevision, statsGeneratedAt: session.getSnapshot().statsGeneratedAt }));
    } finally { session.close(); }
  }
  const live = decodeV2Contract('StreamEvent', { ...base.topics.find(item => item.topic.startsWith('market.stats.'))!, eventId: 'live-six', occurredAt: '2026-10-13T10:02:00.000Z', coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null, sequence: '2', revision: '2' });
  const lower = changedSnapshot('1', '2026-10-13T10:01:00.000Z');
  const rig = transport(call => call === 1 ? base : lower);
  const session = new MarketSession(client(), pool, rig.value);
  try {
    await session.start(); rig.connectLive(); rig.disconnect(); await settle(500); rig.connectLive(); rig.channels.at(-1)!.receive(live); rig.connectLive(); await settle(10000);
    console.log(JSON.stringify({ case: 'lower snapshot then live six', calls: rig.calls, state: session.getSnapshot().stream, error: session.getSnapshot().error, statsGeneratedAt: session.getSnapshot().statsGeneratedAt }));
  } finally { session.close(); }
});

test('list rows keep the newer watermark through all three restart shapes', () => {
  const response = decodeV2Contract('StatsBatchResponse', v2Reads.responses.statsBatchReal.body);
  const row = response.data.items[0];
  const key = queryKeys.statsBatch('api', [row.poolAddress]);
  const cache = new QueryClient();
  cache.setQueryData(key, response);
  const frame = (height: string, projectionRevision: string, volume24hRaw: string) => ({ topic: `market.stats.${row.poolAddress}`, revision: projectionRevision, sequence: projectionRevision, watermark: { ...row.watermark, height, projectionRevision }, payload: { ...row, volume24hRaw, watermark: { ...row.watermark, height, projectionRevision } } });
  expect(installListFrame(cache, key, frame(row.watermark.height, row.watermark.projectionRevision, '5'), { snapshot: true, generatedAt: '2026-10-13T10:00:00.000Z' })).toBe(true);
  const accepted = cache.getQueryData(key);
  // A stale stats frame is handled without invalidating or overwriting the newer row.
  expect(installListFrame(cache, key, frame(String(BigInt(row.watermark.height) - 1n), String(BigInt(row.watermark.projectionRevision) - 1n), '6'), { snapshot: true, generatedAt: '2026-10-13T10:01:00.000Z' })).toBe(true);
  expect(cache.getQueryData(key)).toBe(accepted);
  expect(cache.getQueryData<typeof response>(key)!.data.items[0].volume24hRaw).toBe('5');
  expect(installListFrame(cache, key, frame(row.watermark.height, String(BigInt(row.watermark.projectionRevision) + 1n), '7'), { snapshot: true, generatedAt: '2026-10-13T10:02:00.000Z' })).toBe(true);
  expect(cache.getQueryData<typeof response>(key)!.data.items[0].volume24hRaw).toBe('7');
  cache.clear();
});

test('recovery rejects lower blocks, quarantine, foreign pools, stale timestamps, and superseded answers', async () => {
  vi.useFakeTimers();
  const cases: Array<[string, Snapshot]> = [
    ['lower block', decodeV2Contract('TopicSnapshot', { ...base, generatedAt: '2026-10-13T10:00:00.000Z', topics: base.topics.map(entry => ({ ...entry, watermark: entry.watermark && { ...entry.watermark, height: String(BigInt(entry.watermark.height) - 1n) } })) })],
    ['quarantine', decodeV2Contract('TopicSnapshot', { ...base, generatedAt: '2026-10-13T10:00:00.000Z', topics: base.topics.map(entry => ({ ...entry, watermark: entry.watermark && { ...entry.watermark, integrity: 'quarantined' } })) })],
    ['foreign pool', decodeV2Contract('TopicSnapshot', { ...base, generatedAt: '2026-10-13T10:00:00.000Z', topics: base.topics.map(entry => entry.topic.startsWith('market.stats.') ? { ...entry, payload: { ...entry.payload, poolAddress: '0x' + '1'.repeat(40) } } : entry) })],
  ];
  for (const [name, invalid] of cases) {
    const rig = transport(call => call === 1 ? base : invalid);
    const session = new MarketSession(client(), pool, rig.value);
    try { await session.start(); rig.connectLive(); rig.disconnect(); await settle(1000); rig.connectLive(); expect(session.getSnapshot().error).not.toBeNull(); console.log(JSON.stringify({ rejected: name, error: session.getSnapshot().error })); } finally { session.close(); }
  }
  const staleRig = transport(call => call === 1 ? base : changedSnapshot('2', '2026-10-13T09:00:00.000Z'));
  const staleSession = new MarketSession(client(), pool, staleRig.value);
  try { await staleSession.start(); staleRig.connectLive(); staleRig.disconnect(); await settle(1000); expect(staleSession.getSnapshot().error).toContain('generatedAt regression'); } finally { staleSession.close(); }
  let releaseFirst: ((snapshot: Snapshot) => void) | undefined;
  const lateRig = transport(call => call === 1 ? new Promise<Snapshot>(resolve => { releaseFirst = resolve; }) as unknown as Snapshot : base);
  const lateSession = new MarketSession(client(), pool, lateRig.value);
  try { const first = lateSession.start(); const second = lateSession.start(); releaseFirst!(base); await first; await second; expect(lateSession.getSnapshot().error === 'Older market snapshot response').toBe(false); } finally { lateSession.close(); }
});
