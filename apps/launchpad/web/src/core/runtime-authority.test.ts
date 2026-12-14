// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { loadRuntimeAuthority } from './runtime-authority';
import { authorityEnvelope } from './runtime-authority.test-support';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { RuntimeAuthorityProvider, useRuntimeAuthority, type RuntimeAuthority } from './runtime-authority';
import { authorityServer, inlineDigests, type AuthorityAnswer } from './runtime-authority.test-support';

type Seen = { authority?: RuntimeAuthority; unavailableReason?: string };
const realSetImmediate = globalThis.setImmediate;
let root: Root | undefined;
let host: HTMLElement | undefined;
let seen: Seen[] = [];

function Probe() {
  seen.push(useRuntimeAuthority());
  return null;
}

beforeEach(() => {
  (globalThis as { jsdom?: { reconfigure(options: { url: string }): void } }).jsdom?.reconfigure({ url: 'https://localhost/create' });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  inlineDigests();
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], now: Date.parse('2026-12-01T12:00:00Z') });
  seen = [];
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined; host = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Lets the stand-in fetch, the response stream and the digests finish between fake ticks.
 * With the digests answered inline (inlineDigests) a refresh is a chain of promise jobs only,
 * so one turn of the event loop runs it to the end whatever the machine's load; the extra
 * turns are a margin, and none of them waits on a real timer.
 */
async function settle() {
  for (let index = 0; index < 3; index++) await new Promise(resolve => realSetImmediate(resolve));
}

async function advance(ms: number, step = 500) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(step, ms - elapsed)); await settle(); });
  }
}

async function mount(next?: (call: number) => AuthorityAnswer) {
  const server = authorityServer(next);
  vi.stubGlobal('fetch', server.fetch);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(createElement(RuntimeAuthorityProvider, null, createElement(Probe))); await settle(); });
  await advance(500);
  return server;
}

const latest = () => seen[seen.length - 1]!;

test('authority_refreshes_ten_seconds_before_expiry_or_every_thirty_seconds', async () => {
  const short = await mount(() => ({ kind: 'authority', options: { lifeMs: 20_000 } }));
  const start = short.calls[0]!;
  expect(latest().authority).toBeDefined();
  await advance(60_000);
  // 20 s of life: the next read is due at expiresAt - 10 s, i.e. every 10 s.
  expect(short.calls.slice(0, 7).map(at => Math.round((at - start) / 1000))).toEqual([0, 10, 20, 30, 40, 50, 60]);

  await act(async () => root?.unmount()); root = undefined;
  const long = await mount(() => ({ kind: 'authority', options: { lifeMs: 60_000 } }));
  const longStart = long.calls[0]!;
  await advance(100_000);
  // 60 s of life: expiresAt - 10 s is later than 30 s, so the 30 s cadence wins (each
  // read is scheduled once the previous one has been checked, so allow that slack).
  const gaps = long.calls.slice(0, 4).map((at, index, all) => index === 0 ? at - longStart : at - all[index - 1]!);
  expect(gaps[0]).toBe(0);
  expect(gaps).toHaveLength(4);
  for (const gap of gaps.slice(1)) {
    expect(gap).toBeGreaterThanOrEqual(30_000);
    expect(gap).toBeLessThanOrEqual(31_000);
  }
});

test('authority_survives_failed_and_late_refreshes_until_a_refusal', async () => {
  const script: AuthorityAnswer[] = [
    { kind: 'authority', options: { lifeMs: 20_000 } },
    { kind: 'network-error' },
    { kind: 'status', status: 503 },
    { kind: 'authority', options: { lifeMs: -5_000 } },
    { kind: 'status', status: 502 },
    { kind: 'network-error' },
  ];
  const server = await mount(call => script[call - 1] ?? { kind: 'authority', options: { eligible: false } });
  const first = latest().authority;
  expect(first).toBeDefined();
  const expiry = first!.expiresAt;

  // Through every failed or late read, and well past the attestation's own expiry,
  // the last authority stays in place and nothing reports it unavailable.
  while (server.calls.length < script.length) {
    await advance(1_000);
    expect(latest().authority).toBe(first);
    expect(latest().unavailableReason).toBeUndefined();
  }
  expect(Date.now()).toBeGreaterThan(expiry);
  expect(seen.every(value => value.authority === first || value.authority === undefined && value.unavailableReason === 'Getting ready, one moment')).toBe(true);

  // A real refusal (an ineligible activation) withdraws it.
  const before = server.calls.length;
  while (server.calls.length === before) await advance(1_000);
  await advance(500);
  expect(latest().authority).toBeUndefined();
  expect(latest().unavailableReason).toBeTruthy();
});

test('authority_keeps_its_identity_while_the_content_is_unchanged', async () => {
  let version = 'authority-lifetime-v1';
  const server = await mount(() => ({ kind: 'authority', options: { lifeMs: 20_000, deploymentVersion: version } }));
  const first = latest().authority!;
  const renders = seen.length;
  await advance(60_000);
  expect(server.calls.length).toBeGreaterThanOrEqual(6);
  expect(latest().authority).toBe(first);
  expect(latest().authority!.tradeDeployment).toBe(first.tradeDeployment);
  expect(seen.length).toBe(renders);
  // The refreshed attestation still extends the life of the authority it keeps.
  expect(first.expiresAt).toBeGreaterThan(Date.now());

  version = 'authority-lifetime-v2';
  const calls = server.calls.length;
  while (server.calls.length === calls) await advance(1_000);
  await advance(500);
  expect(latest().authority).not.toBe(first);
  expect(latest().authority!.revision.deploymentVersion).toBe('authority-lifetime-v2');
});

test('requires both the released deployment and the active Go catalogue digest', async () => {
  const version = 'paxeer125-v7.1.0';
  const digest = '634e7b092df7a0c1ee255d35f96ce306e4075502d25b2b32881507585c61edf3';
  const nativeDigest = '29b28cc7b1fec5b19fb16a280d64909099d2f1f86867832c029f46207bb61442';
  const previousDigest = '4897bc9d06cdc2ccd1860d0e95d15e8d5dfb9070aa32aedd572cbee88fbf9d30';
  for (const [deploymentVersion, capabilitySha256, expected] of [
    [version, nativeDigest, true],
    [version, previousDigest, false],
    ['paxeer125-v6.12.0', nativeDigest, false],
    ['paxeer125-v6.12.0', previousDigest, false],
    [version, digest, true],
    [version, 'a'.repeat(64), false],
    ['paxeer125-v6.12.0', digest, false],
    ['paxeer125-v7.1.1', digest, false],
  ] as const) {
    const envelope = await authorityEnvelope({ deploymentVersion });
    const revision = envelope.serialExport.revision;
    revision.capabilitySha256 = capabilitySha256;
    revision.revisionSha256 = createHash('sha256').update(JSON.stringify({ ...revision, revisionSha256: '' })).digest('hex');
    vi.stubGlobal('fetch', async () => Response.json(envelope));
    const load = () => loadRuntimeAuthority(new AbortController().signal);
    expect((await load()).tradeDeployment.callerPayment === true).toBe(expected);
    envelope.attestation.manifestHash = 'c'.repeat(64);
    await expect(load()).rejects.toThrow(/activation/);
    envelope.serialExport.network.chainId = 1;
    await expect(load()).rejects.toThrow(/version/);
  }
});
