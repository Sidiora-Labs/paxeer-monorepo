import { afterEach, expect, test, vi } from 'vitest';
import { resolveContent as october } from 'names-v1';
import * as sdk from '../src/index.js';
import vector from '../../../tests/vectors/names/native_slots_v1.json';
import { liveWords, proofTree } from './storage.mjs';

const [base, middle, leaf] = Object.keys(vector.slots);
const digest = '0x' + 'ab'.repeat(32);
const wordsFor = (name) => liveWords(sdk, name, digest);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(words, time = 130n, change = () => {}) {
  const tree = proofTree(words);
  const requests = [];
  vi.stubGlobal('fetch', async (_, options) => {
    const { method, params } = JSON.parse(options.body);
    if (method === 'eth_blockNumber') return Response.json({ result: '0x8' });
    expect(method).toBe('eth_getProof');
    const [address, slots, height] = params;
    expect(address).toBe(sdk.NAMES_RESOLVER);
    expect(height).toBe(slots.length === 1 ? '0x8' : 'latest');
    requests.push(slots);
    const result = tree.proof(slots);
    change(result, slots);
    return Response.json({ result });
  });
  const chainId = 'hyperpax_125-1';
  const headers = {
    chainId,
    appHashAt: vi.fn(async () => tree.appHash),
    timeAt: vi.fn(async () => time),
  };
  return { requests, chainId, headers, rpcUrl: 'http://localhost' };
}

test('fixed tags match independently encoded slots', () => {
  for (const [name, slots] of Object.entries(vector.slots)) {
    const node = sdk.namehash(name);
    expect({
      node,
      digest: sdk.contenthashSlot(node),
      owner: sdk.nodeOwnerSlot(node),
      resolver: sdk.nodeResolverSlot(node),
      depth: sdk.nodeDepthSlot(node),
      parent: sdk.nodeParentSlot(node),
      version: sdk.nodeVersionSlot(node),
      parentVersion: sdk.nodeParentVersionSlot(node),
    }).toEqual(slots);
  }
  const node = sdk.namehash(base);
  expect(sdk.recordAddrSlot(node, 17n)).toBe(vector.addr);
  expect(sdk.recordNameSlot(node, 17n)).toBe(vector.name);
  expect(sdk.recordTextSlot(node, 17n, 'url')).toBe(vector.text);
  expect(sdk.tokenExpirySlot(sdk.labelhash('alice'))).toBe(vector.expiry);
  expect(sdk.gracePeriodSlot()).toBe(vector.grace);
});

test.each([base, middle, leaf])(
  'one proof at the last live second of %s',
  async (name) => {
    const options = setup(wordsFor(name));
    const target = vector.slots[name];
    const levels = Object.keys(vector.slots)
      .filter((key) => name.endsWith(key))
      .reverse();
    expect(await sdk.resolveContent(name, options)).toEqual({
      digest,
      height: 8n,
      provenTime: 130n,
      endTime: 130n,
      verified: true,
    });
    expect(options.headers.appHashAt).toHaveBeenCalledExactlyOnceWith(
      9n,
      expect.any(AbortSignal)
    );
    expect(options.headers.timeAt).toHaveBeenCalledExactlyOnceWith(
      8n,
      expect.any(AbortSignal)
    );
    expect(options.requests).toEqual([
      [
        target.digest,
        vector.expiry,
        vector.grace,
        target.resolver,
        target.owner,
        ...levels.flatMap((key) => {
          const s = vector.slots[key];
          return [s.version, s.parent, s.parentVersion];
        }),
      ],
    ]);
  }
);

test('published 0.1.0 verifies the same live digest and tree', async () => {
  const options = setup(wordsFor(base));
  const native = await sdk.resolveContent(base, options);
  expect(await october(base, { ...options, resolver: sdk.NAMES_RESOLVER })).toEqual({
    digest: native.digest,
    verified: true,
    height: native.height,
  });
});

test('appHashAt alone cannot establish liveness and other addresses are refused', async () => {
  const options = setup(wordsFor(base));
  const headers = { appHashAt: options.headers.appHashAt };
  await expect(sdk.resolveContent(base, { ...options, headers })).rejects.toThrow(
    'timeAt'
  );
  for (const source of [headers, options.headers]) {
    await expect(
      sdk.resolveContent(base, {
        ...options,
        headers: source,
        resolver: '0x' + '11'.repeat(20),
      })
    ).rejects.toThrow('0x1028');
  }
  expect(options.requests).toHaveLength(0);
});

const top = vector.slots[base];
const shop = vector.slots[middle];
const pay = vector.slots[leaf];
test.each([
  ['before activation', 'names_not_active', (w) => w.clear()],
  ['no expiry', 'never_made', (w) => w.delete(vector.expiry)],
  ['no version', 'never_made', (w) => w.delete(shop.version)],
  ['zero version', 'never_made', (w) => w.set(pay.version, 0n)],
  ['no parent', 'never_made', (w) => w.delete(top.parent)],
  ['past grace', 'ended', () => {}, 131n],
  ['past grace without digest', 'ended', (w) => w.delete(pay.digest), 131n],
  ['sold', 'parent_changed_hands', (w) => w.set(top.version, 4n)],
  ['middle owner changed', 'parent_changed_hands', (w) => w.set(shop.version, 3n)],
  [
    'registered again',
    'parent_changed_hands',
    (w) => {
      w.set(top.version, 5n).set(vector.expiry, 300n);
    },
  ],
  ['wrong parent', 'parent_changed_hands', (w) => w.set(shop.parent, 5n)],
  ['missing snapshot', 'parent_changed_hands', (w) => w.delete(pay.parentVersion)],
  ['foreign resolver', 'resolver_elsewhere', (w) => w.set(pay.resolver, 42n)],
  ['absent digest', 'no_digest', (w) => w.delete(pay.digest)],
  ['stored zero digest', 'no_digest', (w) => w.set(pay.digest, 0n)],
])('%s refuses a site', async (_, reason, edit, time) => {
  const words = wordsFor(leaf);
  edit(words);
  const options = setup(words, time);
  expect(await sdk.resolveContentDetailed(leaf, options)).toMatchObject({
    status: 'unresolved',
    reason,
  });
  expect(await sdk.resolveContent(leaf, options)).toBeNull();
});

test('explicit zero resolver and root snapshot count as unset', async () => {
  const words = wordsFor(base).set(top.resolver, 0n).set(top.parentVersion, 0n);
  expect((await sdk.resolveContent(base, setup(words))).digest).toBe(digest);
});

test('each false word and each damaged proof is refused independently', async () => {
  vi.useFakeTimers();
  const words = wordsFor(leaf);
  async function expectRefusal(edit) {
    const options = setup(words, 100n, edit);
    const refusal = expect(sdk.resolveContent(leaf, options)).rejects.toThrow(sdk.ProofError);
    await vi.advanceTimersByTimeAsync(4000);
    await refusal;
    expect(options.requests).toHaveLength(5);
  }
  for (let i = 0; i < 14; i++) {
    for (const edit of [
      (result) => {
        const value = Buffer.from(result.hexValues[i] || '00'.repeat(32), 'hex');
        value[31] ^= 1;
        result.hexValues[i] = value.toString('hex');
      },
      (result) => {
        const op = result.storageProof[i].ops[0];
        const data = Buffer.from(op.data, 'base64');
        data[data.length - 1] ^= 1;
        op.data = data.toString('base64');
      },
    ]) {
      await expectRefusal(edit);
    }
  }
  for (const edit of [
    (r) => {
      r.address = r.address.slice(0, -1) + '9';
    },
    (r) => {
      r.height = '0x9';
    },
    (r) => {
      r.storageProof.pop();
    },
    (r) => {
      r.storageProof.reverse();
    },
  ]) {
    await expectRefusal(edit);
  }
}, 30000);

// The IAVL path proves the current tree, but the store still commits the old owner.
const older = proofTree(wordsFor(base).set(top.owner, 2n));
function tear(result, slots) {
  result.storageProof[0].ops[1] = older.proof(slots).storageProof[0].ops[1];
}

test('one torn batch then a valid batch resolves in two proof requests', async () => {
  const options = setup(wordsFor(base), 130n, vi.fn().mockImplementationOnce(tear));
  const site = await sdk.resolveContent(base, options);
  expect(site).toMatchObject({ digest, height: 8n, verified: true });
  expect(options.requests).toHaveLength(2);
  expect(options.requests[1]).toEqual(options.requests[0]);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(1);
});

test('always torn batches fail after five proof requests spaced 1000 ms apart', async () => {
  vi.useFakeTimers();
  const times = [];
  const options = setup(wordsFor(base), 130n, (result, slots) => {
    times.push(Date.now());
    tear(result, slots);
  });
  const error = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(4000);
  expect(await error).toBeInstanceOf(sdk.ProofError);
  expect((await error).message).toBe('ics23:simple: Membership verification failed');
  expect(times.map((time) => time - times[0])).toEqual([0, 1000, 2000, 3000, 4000]);
  expect(options.headers.appHashAt).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('one wrong byte in every batch is refused even on the fifth try', async () => {
  const options = setup(wordsFor(base), 130n, (result) => {
    const word = Buffer.from(result.hexValues[0], 'hex');
    word[0] ^= 1;
    result.hexValues[0] = word.toString('hex');
  });
  await expect(sdk.resolveContent(base, options)).rejects.toThrow(sdk.ProofError);
  expect(options.requests).toHaveLength(5);
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

test('a wrong reported height requires a new batch and a new header check', async () => {
  const wrongHeight = (result) => {
    result.height = '0x9';
  };
  const options = setup(wordsFor(base), 130n, vi.fn().mockImplementationOnce(wrongHeight));
  expect((await sdk.resolveContent(base, options)).height).toBe(8n);
  expect(options.requests).toHaveLength(2);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(2);
  expect(options.headers.timeAt).toHaveBeenCalledTimes(1);
});

test('a wrong height on the fifth batch throws that last error', async () => {
  let count = 0;
  const options = setup(wordsFor(base), 130n, (result, slots) => {
    if (++count < 5) tear(result, slots);
    else result.height = '0x9';
  });
  await expect(sdk.resolveContent(base, options)).rejects.toMatchObject({
    message: 'proofOps: Wrong proof height',
    retriesExhausted: true,
  });
  expect(options.requests).toHaveLength(5);
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

test('aborting between proof tries cancels the delay immediately', async () => {
  vi.useFakeTimers();
  const options = setup(wordsFor(base), 130n, tear);
  const controller = new AbortController();
  const result = sdk.resolveContent(base, { ...options, signal: controller.signal });
  await vi.advanceTimersByTimeAsync(75);
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(60000);
  expect(options.requests).toHaveLength(1);
});

function limitedRpc(reply, change) {
  vi.useFakeTimers();
  const options = setup(wordsFor(base), 130n, change);
  const send = globalThis.fetch;
  const calls = [];
  vi.stubGlobal('fetch', async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method !== 'eth_getProof') return send(url, init);
    expect(params[2]).toBe(calls.length < 3 ? 'latest' : '0x8');
    calls.push({ time: Date.now(), slots: params[1] });
    const message = reply(calls.length);
    if (message) return Response.json({ error: { code: -32000, message } });
    return send(url, init);
  });
  return { options, calls };
}

const rate =
  'storage proof query failed (code 36): historical proof rate limited: conflict';
const busy = 'historical proof busy';
const moved = 'storage proof query failed (code 26): invalid height: invalid height';

function batchRpc(reply, change) {
  vi.useFakeTimers();
  const options = setup(wordsFor(base), 130n, change);
  const send = globalThis.fetch;
  const times = [];
  vi.stubGlobal('fetch', async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method !== 'eth_getProof') return send(url, init);
    expect(params[2]).toBe('latest');
    times.push(Date.now());
    const error = reply(times.length);
    return error ? Response.json({ error }) : send(url, init);
  });
  return { options, times };
}

test('code 26 then a valid batch resolves after two proof requests', async () => {
  const { options, times } = batchRpc((n) => n === 1 && { code: -32000, message: moved });
  const site = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await site).toMatchObject({ digest, verified: true });
  expect(times.map((t) => t - times[0])).toEqual([0, 1000]);
});

test('code 26 then a valid slot retries only that slot at the original anchor', async () => {
  const { options, calls } = limitedRpc((n) => [rate, busy, rate, moved][n - 1]);
  const site = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(11900);
  expect(await site).toMatchObject({ digest, height: 8n, verified: true });
  const slots = calls[0].slots;
  expect(calls.slice(3).map((c) => c.slots)).toEqual([
    [slots[0]],
    ...slots.map((slot) => [slot]),
  ]);
  expect(calls[4].time - calls[3].time).toBe(1100);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(1);
  expect(options.headers.timeAt).toHaveBeenCalledTimes(1);
});

test('persistent code 26 throws the fifth answer after five proof requests', async () => {
  const { options, times } = batchRpc((n) => ({ code: -32000, message: moved, data: n }));
  const error = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(4000);
  expect(times.map((t) => t - times[0])).toEqual([0, 1000, 2000, 3000, 4000]);
  expect(await error).toMatchObject({
    retriesExhausted: true,
    cause: { code: -32000, message: moved, data: 5 },
  });
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

test('persistent code 26 stops after five tries at the same fixed slot', async () => {
  const { options, calls } = limitedRpc((n) => n <= 3 ? rate : moved);
  const error = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(7500);
  expect(await error).toMatchObject({ retriesExhausted: true, cause: { message: moved } });
  expect(calls.slice(3).map((c) => c.slots)).toEqual(Array(5).fill([top.digest]));
  expect(calls.slice(3).map((c) => c.time - calls[0].time)).toEqual([
    3100, 4200, 5300, 6400, 7500,
  ]);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(1);
  expect(options.headers.timeAt).toHaveBeenCalledTimes(1);
});

test('cancellation during the code 26 delay prevents another proof request', async () => {
  const { options, times } = batchRpc(() => ({ code: -32000, message: moved }));
  const controller = new AbortController();
  const result = sdk.resolveContent(base, { ...options, signal: controller.signal });
  await vi.advanceTimersByTimeAsync(75);
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(times).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('a code 26 response at 59900 ms cannot restart the proof deadline', async () => {
  vi.useFakeTimers();
  const options = setup(wordsFor(base));
  const send = globalThis.fetch;
  let proofs = 0;
  vi.stubGlobal('fetch', async (url, init) => {
    if (JSON.parse(init.body).method !== 'eth_getProof') return send(url, init);
    proofs++;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 59900);
      init.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal.reason);
      }, { once: true });
    });
    return Response.json({ error: { code: -32000, message: moved } });
  });
  const error = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(60000);
  expect((await error).message).toBe('Proof timed out');
  expect(proofs).toBe(2);
  expect(vi.getTimerCount()).toBe(0);
});

test('code 26 and torn batches share five tries and preserve the last failure', async () => {
  const { options, times } = batchRpc(
    (n) => n % 2 === 0 && { code: -32000, message: moved },
    tear
  );
  const error = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(4000);
  expect(times).toHaveLength(5);
  expect(await error).toMatchObject({
    message: 'ics23:simple: Membership verification failed',
    retriesExhausted: true,
  });
});

test.each([
  [-32000, 'state pruned'],
  [-32000, 'storage proof query failed (code 260): invalid height'],
  [-32001, moved],
])('RPC error %i with message %s is final after one request', async (code, message) => {
  const { options, times } = batchRpc(() => ({ code, message }));
  const error = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(4000);
  expect((await error).message).toContain(message);
  expect(times).toHaveLength(1);
});

test('one torn single-slot proof retries only that slot at the same height', async () => {
  const { options, calls } = limitedRpc(
    (n) => n <= 3 && rate,
    vi.fn().mockImplementationOnce(tear)
  );
  const result = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(12000);
  expect(await result).toMatchObject({ digest, height: 8n, verified: true });
  const slots = calls[0].slots;
  expect(options.requests).toEqual([[slots[0]], ...slots.map((slot) => [slot])]);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(1);
  expect(options.headers.timeAt).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('rate limits cost no proof tries and each slot gets five checks', async () => {
  const attempts = new Map();
  const { options, calls } = limitedRpc(
    (n) => (n <= 3 || n === 5) && rate,
    (result, slots) => {
      const slot = slots[0];
      const attempt = (attempts.get(slot) ?? 0) + 1;
      attempts.set(slot, attempt);
      if (attempt < 5 && [top.digest, vector.expiry].includes(slot)) tear(result, slots);
    }
  );
  const site = sdk.resolveContent(base, options);
  await vi.advanceTimersByTimeAsync(30000);
  expect(await site).toMatchObject({ digest, verified: true });
  expect([...attempts.values()]).toEqual([5, 5, 1, 1, 1, 1, 1, 1]);
  expect(calls).toHaveLength(20);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(1);
});

test('a busy node retries only the refused word under the original header', async () => {
  const { options, calls } = limitedRpc((n) => [rate, busy, rate, null, busy, rate][n - 1]);
  const result = sdk.resolveContent(base, options);
  await vi.advanceTimersByTimeAsync(18000);
  expect((await result).digest).toBe(digest);
  const slots = calls[0].slots;
  expect(options.requests).toEqual(slots.map((slot) => [slot]));
  expect(calls.slice(3).map((c) => c.slots)).toEqual([
    [slots[0]],
    [slots[1]],
    [slots[1]],
    ...slots.slice(1).map((slot) => [slot]),
  ]);
  expect(calls.slice(1).map((c, i) => c.time - calls[i].time)).toEqual([
    1000, 1000, 1100, 1100, 2200, 4000, 1100, 1100, 1100, 1100, 1100, 1100,
  ]);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(1);
  expect(options.headers.timeAt).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('persistent limits stop after one minute with a typed error', async () => {
  const { options, calls } = limitedRpc(() => busy);
  const result = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(60000);
  expect(await result).toBeInstanceOf(sdk.ProofRateLimitError);
  expect((await result).code).toBe('proof_rate_limited');
  expect(calls.at(-1).time - calls[0].time).toBe(57300);
  expect(vi.getTimerCount()).toBe(0);
});

test('other RPC errors midway are final', async () => {
  const { options, calls } = limitedRpc((n) => [busy, rate, busy, null, 'state pruned'][n - 1]);
  const result = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(4200);
  expect((await result).message).toContain('state pruned');
  expect(calls).toHaveLength(5);
  expect(vi.getTimerCount()).toBe(0);
});

test('a singleton proof for a different slot is refused', async () => {
  const { options, calls } = limitedRpc((n) => n <= 3 && rate);
  const send = globalThis.fetch;
  vi.stubGlobal('fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.params[1]?.[0] === vector.expiry) {
      body.params[1] = [top.digest];
      init.body = JSON.stringify(body);
    }
    return send(url, init);
  });
  const result = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(4200);
  expect(calls).toHaveLength(5);
  await vi.advanceTimersByTimeAsync(4400);
  expect(await result).toBeInstanceOf(sdk.ProofError);
  expect(calls).toHaveLength(9);
  expect(calls.slice(4).map((c) => c.slots)).toEqual(Array(5).fill([top.digest]));
  expect(vi.getTimerCount()).toBe(0);
});

test('cancelling a retry leaves no pending requests or timers', async () => {
  const { options, calls } = limitedRpc(() => rate);
  const controller = new AbortController();
  const result = sdk.resolveContent(base, { ...options, signal: controller.signal });
  await vi.advanceTimersByTimeAsync(3400);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  await vi.advanceTimersByTimeAsync(60000);
  expect(calls).toHaveLength(4);
  expect(vi.getTimerCount()).toBe(0);
});

test('a second latest batch can succeed before the fallback', async () => {
  const { options, calls } = limitedRpc((n) => n === 1 && busy);
  const result = sdk.resolveContent(base, options);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await result).digest).toBe(digest);
  expect(calls.map((c) => c.slots.length)).toEqual([8, 8]);
});

function movingTip(match, { torn = false, after = 130n, step = 1n } = {}) {
  vi.useFakeTimers();
  const change = torn ? vi.fn().mockImplementationOnce(tear) : undefined;
  const options = setup(wordsFor(base), 130n, change);
  const root = proofTree(wordsFor(base)).appHash;
  const hash = (height) => height === match ? root : new Uint8Array(32);
  const send = globalThis.fetch;
  let slow = false;
  let tip = 100n;
  const tips = [];
  vi.stubGlobal('fetch', async (url, init) => {
    expect(JSON.parse(init.body).method).toBe('eth_getProof');
    if (!torn || options.requests.length) {
      // Isolate the original proof's header window while the other request stalls.
      if (slow) return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
      slow = true;
      await new Promise((resolve) => setTimeout(resolve, 6000));
      tip = after;
    }
    return send(url, init);
  });
  options.headers.latestCommit = async () => {
    if (tips.length >= 2) tip += step;
    tips.push(tip);
    return { height: tip, appHash: hash(tip) };
  };
  options.headers.appHashAt.mockImplementation(async (h) => hash(h));
  const result = sdk.resolveContent(base, options).catch((e) => e);
  return { options, result, tips };
}

test.each([
  ['a slow proof', false],
  ['a torn proof then a slow second proof', true],
])('%s resolves 20 blocks above the first tip after 30 commits', async (_, torn) => {
  const { options, result, tips } = movingTip(121n, { torn });
  await vi.advanceTimersByTimeAsync(torn ? 7000 : 6000);
  expect(await result).toMatchObject({ digest, height: 120n, verified: true });
  expect(tips).toEqual([100n, 130n]);
  expect(options.requests).toHaveLength(torn ? 2 : 1);
  expect(options.headers.appHashAt.mock.calls.map(([h]) => h)).toEqual(
    Array.from({ length: 9 }, (_, i) => 129n - BigInt(i))
  );
  expect(options.headers.timeAt).toHaveBeenCalledExactlyOnceWith(120n, expect.any(AbortSignal));
});

test('a header 13 commits below the first tip stays excluded after 30 commits', async () => {
  const { options, result } = movingTip(87n);
  await vi.advanceTimersByTimeAsync(9000);
  expect((await result).message).toContain('No matching committed app hash');
  expect(options.headers.appHashAt.mock.calls.at(-1)[0]).toBe(88n);
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

test('a missing root stops twelve commits past the first tip after the proof', async () => {
  const { options, result, tips } = movingTip(143n);
  await vi.advanceTimersByTimeAsync(9250);
  expect((await result).message).toContain('No matching committed app hash');
  expect(tips).toEqual([100n, ...Array.from({ length: 13 }, (_, i) => 130n + BigInt(i))]);
  expect(options.requests).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('a lower tip after the proof keeps the original upper bound', async () => {
  const { result, tips } = movingTip(112n, { after: 98n });
  await vi.advanceTimersByTimeAsync(9500);
  expect(await result).toMatchObject({ height: 111n, verified: true });
  expect(tips.at(-1)).toBe(112n);
});

test('a later tip jumping past the ceiling cannot authorize its own root', async () => {
  const { options, result, tips } = movingTip(150n, { step: 20n });
  await vi.advanceTimersByTimeAsync(6250);
  expect((await result).message).toContain('No matching committed app hash');
  expect(tips).toEqual([100n, 130n, 150n]);
  expect(options.headers.appHashAt.mock.calls.slice(-12).map(([h]) => h)).toEqual(
    Array.from({ length: 12 }, (_, i) => 142n - BigInt(i))
  );
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

test('a missing root with a stalled tip stops 15 seconds after the slow proof', async () => {
  const { result, options } = movingTip(undefined, { step: 0n });
  const finished = vi.fn();
  result.then(finished);
  await vi.advanceTimersByTimeAsync(20999);
  expect(finished).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect((await result).message).toContain('No matching committed app hash');
  expect(options.requests).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('the last header in the window commits the time of the preceding block', async () => {
  const options = setup(wordsFor(base));
  const root = proofTree(wordsFor(base)).appHash;
  options.headers.appHashAt.mockImplementation(async (h) =>
    h === 20n ? root : new Uint8Array(32)
  );
  expect((await sdk.resolveContent(base, options)).height).toBe(19n);
  expect(options.headers.timeAt).toHaveBeenCalledExactlyOnceWith(
    19n,
    expect.any(AbortSignal)
  );
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(12);
});

test('no matching header within twelve commits refuses the proof', async () => {
  const options = setup(wordsFor(base));
  options.headers.appHashAt.mockResolvedValue(new Uint8Array(32));
  await expect(sdk.resolveContent(base, options)).rejects.toThrow(
    'No matching committed app hash'
  );
  expect(options.requests).toHaveLength(1);
  expect(options.headers.appHashAt).toHaveBeenCalledTimes(12);
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

test('a stalled commit source stops after fifteen seconds', async () => {
  vi.useFakeTimers();
  const options = setup(wordsFor(base));
  options.headers.appHashAt.mockResolvedValue(new Uint8Array(32));
  options.headers.latestCommit = async () => ({
    height: 8n,
    appHash: new Uint8Array(32),
  });
  const result = sdk.resolveContent(base, options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(15000);
  expect(await result).toBeInstanceOf(sdk.ProofError);
  expect(options.requests).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('slots verified by different roots cannot be combined', async () => {
  const other = proofTree(wordsFor(base).set(top.owner, 99n));
  const options = setup(wordsFor(base), 100n, (result) => {
    const replacement = other.proof([top.owner]);
    result.storageProof[4] = replacement.storageProof[0];
    result.hexValues[4] = replacement.hexValues[0];
  });
  await expect(sdk.resolveContent(base, options)).rejects.toThrow(sdk.ProofError);
  expect(options.headers.timeAt).not.toHaveBeenCalled();
});

function racingRpc(...replies) {
  vi.useFakeTimers();
  const options = setup(wordsFor(base));
  const send = globalThis.fetch;
  const starts = [];
  const cancelled = [];
  let open = 0;
  let peak = 0;
  vi.stubGlobal('fetch', async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method !== 'eth_getProof') return send(url, init);
    expect(params[1]).toHaveLength(8);
    expect(params[2]).toBe('latest');
    const index = starts.push(Date.now()) - 1;
    peak = Math.max(peak, ++open);
    try {
      const reply = replies[index] ?? replies.at(-1);
      const delay = typeof reply === 'number' ? reply : reply.delay;
      if (delay) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, delay);
          init.signal.addEventListener('abort', () => {
            cancelled.push(index);
            clearTimeout(timer);
            reject(init.signal.reason);
          }, { once: true });
        });
      }
      if (reply.status) return new Response(null, { status: reply.status });
      if (reply.error) throw reply.error;
      const outcome = reply.outcome ?? reply;
      if (outcome === busy || outcome === rate)
        return Response.json({ error: { code: -32000, message: outcome } });
      const response = await send(url, init);
      if (outcome !== tear) return response;
      const { result } = await response.json();
      tear(result, params[1]);
      return Response.json({ result });
    } finally {
      open--;
    }
  });
  const controller = new AbortController();
  const answer = sdk.resolveContent(base, { ...options, signal: controller.signal }).catch(e => e);
  return {
    answer, controller, cancelled, options,
    times: () => starts.map(t => t - starts[0]),
    counts: () => ({ open, peak }),
  };
}

test('latest race cancels a slow first proof when the second verifies', async () => {
  const node = racingRpc(14000, 'good');
  await vi.advanceTimersByTimeAsync(1000);
  expect(node.times()).toEqual([0, 1000]);
  expect(await node.answer).toMatchObject({ digest, verified: true });
  expect(node.cancelled).toEqual([0]);
  expect(node.counts()).toEqual({ open: 0, peak: 2 });
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  ['HTTP 502', { status: 502 }],
  ['HTTP 429', { status: 429 }],
  ['a cut connection', { error: new TypeError('connection closed') }],
])('latest race keeps the first proof when the second gets %s', async (_, failure) => {
  const node = racingRpc(5000, failure);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await node.answer).toMatchObject({ digest, verified: true });
  expect(node.times()).toEqual([0, 1000]);
  expect(node.options.headers.timeAt).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('latest race keeps the second proof when the first request fails', async () => {
  const node = racingRpc({ delay: 1500, status: 502 }, 4000);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await node.answer).toMatchObject({ digest, verified: true });
  expect(node.times()).toEqual([0, 1000]);
  expect(vi.getTimerCount()).toBe(0);
});

test('latest race reports the last error when both requests fail', async () => {
  const error = new TypeError('connection closed');
  const node = racingRpc({ delay: 5000, error }, { status: 429 });
  await vi.advanceTimersByTimeAsync(5000);
  expect(await node.answer).toBe(error);
  expect(node.times()).toEqual([0, 1000]);
  expect(node.options.headers.timeAt).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('latest race retries the whole proof after two refusals', async () => {
  const node = racingRpc(rate, busy, 'good');
  await vi.advanceTimersByTimeAsync(2000);
  expect(node.times()).toEqual([0, 1000, 2000]);
  expect(await node.answer).toMatchObject({ digest, verified: true });
});

test('latest race discards a wrong proof and checks a fresh one independently', async () => {
  const node = racingRpc(tear, 'good');
  await vi.advanceTimersByTimeAsync(1000);
  expect(node.times()).toEqual([0, 1000]);
  expect(await node.answer).toMatchObject({ digest, verified: true });
  expect(node.options.headers.appHashAt).toHaveBeenCalledTimes(1);
  expect(node.options.headers.timeAt).toHaveBeenCalledTimes(1);
});

test('latest race rejects two wrong proofs and all remaining wrong tries', async () => {
  const node = racingRpc(tear, tear);
  await vi.advanceTimersByTimeAsync(4000);
  expect(node.times()).toEqual([0, 1000, 2000, 3000, 4000]);
  expect(await node.answer).toMatchObject({ retriesExhausted: true });
  expect(await node.answer).toBeInstanceOf(sdk.ProofError);
  expect(node.options.headers.timeAt).not.toHaveBeenCalled();
});

test('latest race never falls back to slots after a bad proof and refusals', async () => {
  const node = racingRpc(tear, busy, rate, busy);
  await vi.advanceTimersByTimeAsync(3000);
  expect(node.times()).toEqual([0, 1000, 2000, 3000]);
  expect(await node.answer).toBeInstanceOf(sdk.ProofError);
  expect(node.options.headers.timeAt).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

test('latest race lets the first proof win while the second awaits its header', async () => {
  const node = racingRpc(1100, 'good');
  let stopped = false;
  node.options.headers.appHashAt.mockImplementationOnce((_, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        stopped = true;
        reject(signal.reason);
      }, { once: true });
    })
  );
  await vi.advanceTimersByTimeAsync(1100);
  expect(await node.answer).toMatchObject({ digest, verified: true });
  expect(node.options.headers.appHashAt).toHaveBeenCalledTimes(2);
  expect(node.options.headers.timeAt).toHaveBeenCalledTimes(1);
  expect(stopped).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test('latest race cancels both open requests when the reader leaves', async () => {
  const node = racingRpc(14000);
  await vi.advanceTimersByTimeAsync(4500);
  node.controller.abort();
  expect(await node.answer).toBe(node.controller.signal.reason);
  expect(node.cancelled).toEqual([0, 1]);
  expect(node.counts()).toEqual({ open: 0, peak: 2 });
  expect(vi.getTimerCount()).toBe(0);
});

test('latest race keeps at most two requests open and spaces replacement starts', async () => {
  const node = racingRpc(14000, busy, rate, 'good');
  await vi.advanceTimersByTimeAsync(3000);
  expect(node.times()).toEqual([0, 1000, 2000, 3000]);
  expect(await node.answer).toMatchObject({ digest, verified: true });
  expect(node.counts()).toEqual({ open: 0, peak: 2 });
  expect(node.cancelled).toEqual([0]);
});

for (const [label, outcome] of [['torn proof', tear], ['rate limit', rate]]) {
  test.each([
    ['502', { status: 502 }],
    ['429', { status: 429 }],
    ['cut', { error: new TypeError('connection closed') }],
  ])(`a %s on the extra request preserves the retry after a ${label}`, async (_, failure) => {
    const node = racingRpc({ delay: 5000, outcome }, failure, 'good');
    await vi.advanceTimersByTimeAsync(4999);
    expect(node.times()).toEqual([0, 1000]);
    await vi.advanceTimersByTimeAsync(151);
    expect(await node.answer).toMatchObject({ digest, verified: true });
    expect(node.times()).toEqual([0, 1000, outcome === tear ? 5150 : 5000]);
    expect(node.counts()).toEqual({ open: 0, peak: 2 });
    expect(vi.getTimerCount()).toBe(0);
  });
}

test('a transport error after the other connection was lost ends the read', async () => {
  const node = racingRpc({ delay: 5000, status: 502 }, { error: new TypeError('cut') }, 'good');
  await vi.advanceTimersByTimeAsync(6000);
  expect((await node.answer).message).toBe('RPC HTTP status 502');
  expect(node.times()).toEqual([0, 1000]);
  expect(vi.getTimerCount()).toBe(0);
});
