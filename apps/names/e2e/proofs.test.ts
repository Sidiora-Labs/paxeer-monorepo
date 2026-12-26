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

test('readers share one in-flight proof and release it on settlement', async () => {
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
  const work = Promise.withResolvers<DetailedResolution>();
  const alone = read('other', (signal) => {
    shared = signal;
    return work.promise;
  }, last.signal);
  last.abort();
  await assert.rejects(alone, { name: 'AbortError' });
  assert.equal(shared?.aborted, false);
  const next = read('other', async () => assert.fail('started a duplicate read'));
  work.resolve(site);
  assert.equal(await next, site);
  assert.equal(shared?.aborted, true);
});

test('a retry after the page deadline joins one continuing read', async () => {
  let now = 100_000;
  const read = shareProofs(() => now);
  const pending = Promise.withResolvers<DetailedResolution>();
  let calls = 0;
  const load = (signal: AbortSignal) => {
    calls++;
    signal.addEventListener('abort', () => pending.reject(signal.reason), { once: true });
    return pending.promise;
  };
  const page = new AbortController();
  const first = read('site', load, page.signal);
  now += 14_000;
  page.abort(new DOMException('Timeout', 'TimeoutError'));
  await assert.rejects(first, { name: 'TimeoutError' });
  const retry = read('site', load);
  assert.equal(calls, 1);
  pending.resolve(site);
  assert.equal(await retry, site);
  assert.equal(await read('site', load), site);
  assert.equal(calls, 1);
  // Reusing the answer does not extend its deadline.
  now += 15_000;
  assert.equal(await read('site', async () => { calls++; return site; }), site);
  assert.equal(calls, 2);
});

test('a retry at 24 seconds reuses a 20-second read after the visitor left at 14', async () => {
  let now = 100_000;
  const read = shareProofs(() => now);
  const pending = Promise.withResolvers<DetailedResolution>();
  const settled = Promise.withResolvers<void>();
  let calls = 0;
  const load = (signal: AbortSignal) => {
    calls++;
    signal.addEventListener('abort', () => settled.resolve(), { once: true });
    return pending.promise;
  };
  const page = new AbortController();
  const first = read('site', load, page.signal);
  now = 114_000;
  page.abort();
  await assert.rejects(first, { name: 'AbortError' });
  now = 120_000;
  pending.resolve(site);
  await settled.promise;
  now = 124_000;
  assert.equal(await read('site', load), site);
  assert.equal(calls, 1);
  now = 134_999;
  assert.equal(await read('site', load), site);
  assert.equal(calls, 1);
  now = 135_000;
  await read('site', load);
  assert.equal(calls, 2);
});

test('a slow proof stops being reusable at the name end even inside its 15 seconds', async () => {
  let now = 100_000;
  const read = shareProofs(() => now);
  const proof = read('site', async () => site);
  now = 130_000;
  await proof;
  now = 139_999;
  assert.equal(await read('site', async () => assert.fail('duplicate read')), site);
  now = 140_000;
  const ended = await read('site', async () => ({
    ...site, status: 'unresolved', reason: 'ended',
  }));
  assert.equal(ended.status, 'unresolved');
});

test('a read lasting exactly five seconds gets no extension', async () => {
  let now = 100_000;
  const read = shareProofs(() => now);
  const proof = read('site', async () => site);
  now += 5000;
  await proof;
  let calls = 0;
  await read('site', async () => { calls++; return site; });
  assert.equal(calls, 1);
});

test('a full pending map admits retries and releases space after failure', async () => {
  const read = shareProofs(() => 101_000);
  const pending = Promise.withResolvers<DetailedResolution>();
  let calls = 0;
  const load = () => { calls++; return pending.promise; };
  for (let i = 0; i < 64; i++) {
    const page = new AbortController();
    const first = read(String(i), load, page.signal);
    page.abort();
    await assert.rejects(first, { name: 'AbortError' });
  }
  await assert.rejects(read('extra', async () => site), /Too many pending proofs/);
  const retry = read('0', load);
  assert.equal(calls, 64);
  pending.reject(new Error('offline'));
  await assert.rejects(retry, /offline/);
  assert.equal(await read('extra', async () => site), site);
});
