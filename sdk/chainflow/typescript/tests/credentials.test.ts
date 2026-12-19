import { test } from 'node:test';
import assert from 'node:assert/strict';
import ChainflowDataGateway from '../dist/esm/index.js';

test('health can be read without credentials', async () => {
  const client = new ChainflowDataGateway({ fetch: async () => new Response('ok') });
  assert.equal(await client.gateway.listHealth(), 'ok');
});

test('health, data, minting and upgrades each use only their own credentials', async () => {
  const requests = [];
  const client = new ChainflowDataGateway({
    restAPIKey: async () => 'read',
    wsMintKey: async () => 'mint',
    wsToken: () => 'stream',
    fetch: async (url, init) => {
      requests.push([new URL(url).search, new Headers(init.headers).get('x-api-key')]);
      return new Response('{}');
    },
  });
  await client.gateway.listHealth();
  await client.markets.list();
  await client.gateway.createWebSocketToken({ symbol: 'btc' });
  assert.deepEqual(requests, [['', null], ['', 'read'], ['', 'mint']]);
  assert.deepEqual(client.webSocketAuthHeaders(), {});
  assert.deepEqual(client.webSocketAuthQuery(), { token: 'stream' });
});
