import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Operations, SdkClient, type V2ContractTypes } from '@kindle/sdk';
import { serveRecorded, v2Reads, type Replay } from '@/core/test-fixtures/market-production/v2-reads';
import { PoolIndexingError, PoolNotFoundError, resolvePoolIdentity, type PoolRegistryEntry } from './pool-resolver';

type SearchResponse = V2ContractTypes['SearchResponse'];

const { unknown } = v2Reads.pools;
const requestId = '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01';
const searchEmpty: SearchResponse = { requestId, generatedAt: '2026-10-13T07:12:36.000Z', nextCursor: null, quality: 'complete', revision: '3', watermark: null, data: { items: [] } };
const entry: PoolRegistryEntry = { poolAddress: unknown, tokenAddress: '0x' + 'c8'.repeat(20), creator: '0x' + 'd9'.repeat(20), createdBlock: '42' };

let replay: Replay;
beforeAll(async () => { replay = await serveRecorded([v2Reads.responses.poolDetailNotFound], (_method, url) => url.pathname === '/v2/search' ? { status: 200, body: searchEmpty } : undefined); });
afterAll(async () => { await replay.close(); });

function operations() {
  const client = new SdkClient({ apiOrigin: replay.origin, identityOrigin: replay.origin, mediaOrigin: replay.origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  return new Operations(client);
}

describe('pool resolver when detail and search both miss', () => {
  it('reports indexing pending when the on-chain registry knows the pool', async () => {
    const asked: string[] = [];
    const failure = await resolvePoolIdentity(unknown, { operations: operations(), registry: async pool => { asked.push(pool); return entry; } }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PoolIndexingError);
    expect(failure).not.toBeInstanceOf(PoolNotFoundError);
    expect((failure as PoolIndexingError).entry).toEqual(entry);
    expect(asked).toEqual([unknown]);
  });

  it('stays not found when the registry has no such pool or cannot be read', async () => {
    for (const registry of [async () => null, async () => { throw new Error('rpc down'); }]) {
      const failure = await resolvePoolIdentity(unknown, { operations: operations(), registry }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PoolNotFoundError);
    }
  });
});
