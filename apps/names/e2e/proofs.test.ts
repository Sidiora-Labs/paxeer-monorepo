import assert from 'node:assert/strict';
import test from 'node:test';
import type { DetailedResolution } from '@sidioralabs/paxeer-names';
import { shareProofs } from '../src/lib/proofs.ts';

const site: DetailedResolution = {
  status: 'resolved',
  provenTime: 100n, height: 8n, expiry: 110n, endTime: 140n,
  owner: '0x1', resolver: '0x0',
  resolution: {
    verified: true, digest: '0x1234', provenTime: 100n, height: 8n, endTime: 140n,
  },
};

test('proofs expire five seconds from proof time, not from receipt', async () => {
  let calls = 0;
  let now = 103_500;
  const read = shareProofs(() => now);
  const load = async () => { calls++; return site; };
  await read('site', load);
  now = 104_999;
  await read('site', load);
  assert.equal(calls, 1);
  now = 105_000;
  await read('site', load);
  await read('site', load);
  assert.equal(calls, 3);
});

test('a proof is never reused past the registration end', async () => {
  let calls = 0;
  let now = 100_000;
  const read = shareProofs(() => now);
  const load = async (): Promise<DetailedResolution> => {
    calls++;
    return { ...site, endTime: 101n, resolution: { ...site.resolution, endTime: 101n } };
  };
  await read('site', load);
  now = 102_000;
  await read('site', load);
  assert.equal(calls, 2);
});

test('refusals and errors leave no cached answer', async () => {
  const read = shareProofs(() => 101_000);
  await assert.rejects(read('site', async () => { throw new Error('offline'); }));
  const missing = await read('site', async () => ({
    ...site, status: 'unresolved', reason: 'no_digest',
  }));
  assert.equal(missing.status, 'unresolved');
  assert.equal(await read('site', async () => site), site);
});

test('readers share one in-flight proof and cancel only when the last reader leaves', async () => {
  const read = shareProofs(() => 101_000);
  const pending = Promise.withResolvers<DetailedResolution>();
  let calls = 0;
  let shared: AbortSignal | undefined;
  const load = (signal: AbortSignal) => {
    calls++;
    shared = signal;
    return pending.promise;
  };
  const visitor = new AbortController();
  const first = read('site', load, visitor.signal);
  const second = read('site', load);
  visitor.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(shared?.aborted, false);
  assert.equal(calls, 1);
  pending.resolve(site);
  assert.equal(await second, site);
  const last = new AbortController();
  const alone = read('other', (signal) => {
    shared = signal;
    return new Promise(() => {});
  }, last.signal);
  last.abort();
  await assert.rejects(alone, { name: 'AbortError' });
  assert.equal(shared?.aborted, true);
});
