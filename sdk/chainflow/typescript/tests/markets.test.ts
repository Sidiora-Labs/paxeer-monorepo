import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ChainflowDataGateway, { InternalServerError } from '../dist/esm/index.js';
import type { MarketRecord } from '../dist/esm/resources/markets.js';

// Check the published declarations too. The runtime passes through JSON as-is.
const withheld = {
  price: null,
  change_24h: null,
  perp_mark_price: null,
  perp_index_price: null,
  perp_basis_bps: null,
  price_status: 'unavailable',
} satisfies Partial<MarketRecord>;

async function list(body: string) {
  const client = new ChainflowDataGateway({
    restAPIKey: 'mock',
    fetch: async () => new Response(body, { headers: { 'content-type': 'application/json' } }),
  });
  return (await client.markets.list()).markets;
}

function fixture(name: string) {
  return readFileSync(new URL(`../../fixtures/markets/${name}.json`, import.meta.url), 'utf8');
}

test('market summaries preserve withheld, held, future and missing prices', async () => {
  const legacy = await list(fixture('legacy'));
  assert.equal(legacy.length, 18);
  assert.ok(legacy.every((row) => !('price_status' in row) && typeof row.price === 'number'));
  assert.equal(legacy[1].change_24h, 0);
  const futureStatus: MarketRecord['price_status'] = 'under_review';
  for (const name of ['unavailable', 'held', 'future', 'missing']) {
    const rows = await list(fixture(name));
    assert.equal(rows.length, 18);
    assert.equal(JSON.stringify(rows.slice(1)), JSON.stringify(legacy.slice(1)));
    const row = rows[0];
    if (name === 'unavailable') assert.deepEqual(row, { ...legacy[0], ...withheld });
    if (name === 'held') assert.deepEqual(row, { ...legacy[0], price_status: 'held' });
    if (name === 'future') assert.deepEqual(row, { ...legacy[0], price_status: futureStatus });
    if (name === 'missing') assert.ok(!Object.hasOwn(row, 'price'));
    assert.deepEqual(await list(JSON.stringify({ ts: 1, markets: rows })), rows);
    const client = new ChainflowDataGateway({
      restAPIKey: 'mock',
      fetch: async () => Response.json({ ts: 1, market: row }),
    });
    assert.deepEqual((await client.markets.retrieve('BTC')).market, row);
  }
});

test('single ticker exposes 503 after the default retries', async () => {
  let attempts = 0;
  const client = new ChainflowDataGateway({
    restAPIKey: 'mock',
    fetch: async () => {
      attempts++;
      return new Response(null, { status: 503, headers: { 'retry-after-ms': '1' } });
    },
  });
  await assert.rejects(client.markets.retrieveTicker('BTC'), (err: unknown) =>
    err instanceof InternalServerError && err.status === 503,
  );
  assert.equal(attempts, 3);
});
