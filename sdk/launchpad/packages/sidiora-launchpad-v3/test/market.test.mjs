import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeFunctionData, getAddress, maxUint256, zeroAddress } from 'viem';
import { buildTrade, connectIncipio, deploymentFromDocument, MarketHttpError, routerAbi } from '../dist/index.js';

const deployment = deploymentFromDocument(JSON.parse(readFileSync(
  new URL('../../../../../sdk/launchpad/shared/config/deployment/current.json', import.meta.url),
)));
const poolAddress = getAddress(deployment.factory);
const tokenAddress = getAddress(deployment.usdl);
const pool = { poolAddress, tokenAddress, chainId: '125' };
const origin = 'https://data.example.org';
const discovery = { documentVersion: 1, chain: { id: 125 }, endpoints: { data: origin } };
const from = new Date(0);
const to = new Date(60000);
const price = { numerator: '9007199254740993', denominator: '10' };

function transport(t, ...responses) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.ok(options.signal instanceof AbortSignal);
    requests.push(new URL(url));
    const body = responses.shift();
    return body instanceof Response ? body : Response.json(body);
  });
  return requests;
}

test('read one market, retaining precision, quality and interval', async t => {
  const result = data => ({ data, quality: 'partial' });
  const trade = { side: 'sell', tokenAmountRaw: '1', usdlAmountRaw: '2' };
  const candle = { start: from.toISOString(), open: price, high: price, low: price, close: price, volumeUsdlRaw: '3' };
  const requests = transport(t, discovery, result({ items: [pool] }),
    result({ pool, stats: { poolAddress, spotPriceUsdlRaw: price.numerator } }),
    result({ items: [{ poolAddress, ...trade }] }),
    result({ items: [{ poolAddress, interval: '1m', ...candle }] }),
    result({ pool, stats: { poolAddress, spotPriceUsdlRaw: null } }));
  const api = await connectIncipio();
  assert.equal(api.chainId, 125);
  assert.deepEqual(await api.coins(1), { quality: 'partial', items: [{ poolAddress, tokenAddress }] });
  assert.equal((await api.coin(poolAddress)).spotPriceUsdlRaw, price.numerator);
  assert.deepEqual((await api.trades(poolAddress)).items, [trade]);
  assert.deepEqual((await api.candles(poolAddress, '1m', from, to)).items, [candle]);
  assert.equal((await api.coin(poolAddress)).spotPriceUsdlRaw, null);
  const path = origin + '/v2/pools/' + poolAddress.toLowerCase();
  assert.deepEqual(requests.map(url => url.href.split('?')[0]), [
    'https://launchpad.paxeer.app/agents/interface.json', origin + '/v2/pools',
    path, path + '/trades', path + '/candles', path,
  ]);
  assert.equal(requests[1].search, '?sort=new&limit=1');
  assert.equal(requests[3].search, '?limit=5');
  assert.deepEqual(Object.fromEntries(requests[4].searchParams), {
    interval: '1m', from: from.toISOString(), to: to.toISOString(), limit: '5',
  });
});

test('reject unexpected network, document version and non-origin data endpoints', async t => {
  transport(t, { ...discovery, chain: { id: 1 } }, { ...discovery, documentVersion: 2 },
    { ...discovery, endpoints: { data: 'http://example.org' } },
    { ...discovery, endpoints: { data: origin + '/other' } });
  for (let i = 0; i < 4; i++) await assert.rejects(connectIncipio());
});

test('fail before fetching invalid reads', async t => {
  const requests = transport(t, discovery);
  const api = await connectIncipio();
  await assert.rejects(api.coins(101), RangeError);
  await assert.rejects(api.trades(poolAddress, 0), RangeError);
  await assert.rejects(api.coin(zeroAddress), TypeError);
  await assert.rejects(api.candles(poolAddress, '1m', to, from), RangeError);
  await assert.rejects(api.candles(poolAddress, '2m', from, to), RangeError);
  assert.equal(requests.length, 1);
});

test('surface HTTP errors and reject mismatched or malformed market data', async t => {
  const result = items => ({ quality: 'complete', data: { items } });
  transport(t, discovery, new Response(null, { status: 429 }), result([{ ...pool, chainId: '1' }]),
    result([{ poolAddress: tokenAddress }]), result([{ poolAddress, side: 'buy', tokenAmountRaw: 1 }]),
    result([{ poolAddress, interval: '1m', start: from.toISOString(), open: { ...price, denominator: '0' } }]));
  const api = await connectIncipio();
  await assert.rejects(api.coins(), error => error instanceof MarketHttpError && error.status === 429);
  await assert.rejects(api.coins(), /chain/);
  await assert.rejects(api.trades(poolAddress), /mismatch/);
  await assert.rejects(api.trades(poolAddress), /amount/);
  await assert.rejects(api.candles(poolAddress, '1m', from, to), /denominator/);
});

const input = {
  chainId: 125, router: deployment.router, pool: poolAddress, side: 'buy',
  amountIn: 1n << 80n, minOut: 1n, deadline: BigInt(Math.floor(Date.now() / 1000)) + 3600n,
};
for (const side of ['buy', 'sell']) {
  test(`prepare unsigned ${side} without a transport`, () => {
    const tx = buildTrade({ ...input, side });
    assert.equal(tx.to, getAddress(input.router));
    assert.equal(tx.chainId, 125);
    assert.equal(tx.value, 0n);
    assert.deepEqual(decodeFunctionData({ abi: routerAbi, data: tx.data }), {
      functionName: side, args: [input.pool, input.amountIn, input.minOut, input.deadline],
    });
  });
}

test('refuse unsafe trade inputs', () => {
  for (const change of [
    { chainId: 1 }, { router: zeroAddress }, { pool: 'invalid' }, { side: 'approve' },
    { amountIn: 0n }, { amountIn: 1 }, { minOut: 0n }, { minOut: maxUint256 + 1n }, { deadline: 1n },
  ]) assert.throws(() => buildTrade({ ...input, ...change }));
});
