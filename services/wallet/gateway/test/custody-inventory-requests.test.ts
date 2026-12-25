import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it, test, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { startIdentityProvider, type IdentityProvider } from './support/identity.js';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';

const ADMIN_TOKEN = randomBytes(32).toString('hex');
const USER_ID = randomUUID();
const KEY_ID = `wallet:${USER_ID}:standard:secp256k1:0`;
const PUBLIC_KEY = `04${'ab'.repeat(64)}`;

let idp: IdentityProvider;
let pg: EphemeralPostgres;
let app: FastifyInstance;
let poolModule: typeof import('../src/db/pool.js');
let inventoryDir: string;
let inventoryFile: string;
let inventoryPublicKeyFile: string;
let authorityPrivateKey: ReturnType<typeof generateKeyPairSync>['privateKey'];
let sequence = 0;

function writeInventory(keys: unknown[]): void {
  sequence += 1;
  const header = Buffer.from(
    JSON.stringify({ alg: 'ES256', typ: 'wallet-custody-inventory+jwt' })
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      version: 1,
      iss: `${idp.url}/auth/v1`,
      aud: 'wallet-custody-inventory',
      tenant: 'custody-inventory-requests-test',
      sequence: String(sequence),
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      protocol: 'wallet',
      threshold: 3,
      members: Array.from({ length: 5 }, (_, i) => ({
        id: `node-${i + 1}`,
        spki_sha256: `${String(i + 1).repeat(64)}`,
      })),
      keys,
    })
  ).toString('base64url');
  const input = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(input), {
    key: authorityPrivateKey,
    dsaEncoding: 'ieee-p1363',
  });
  writeFileSync(inventoryFile, `${input}.${signature.toString('base64url')}`);
}

beforeAll(async () => {
  idp = await startIdentityProvider();
  inventoryDir = mkdtempSync(join(tmpdir(), 'custody-inventory-requests-'));
  inventoryFile = join(inventoryDir, 'inventory.jwt');
  inventoryPublicKeyFile = join(inventoryDir, 'inventory-public.pem');
  const authority = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  authorityPrivateKey = authority.privateKey;
  const identityPrivateKeyFile = join(inventoryDir, 'identity-private.pem');
  writeFileSync(
    identityPrivateKeyFile,
    authority.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    {
      mode: 0o600,
    }
  );
  writeFileSync(
    inventoryPublicKeyFile,
    authority.publicKey.export({ type: 'spki', format: 'pem' })
  );
  writeInventory([]);

  Object.assign(process.env, {
    SUPABASE_URL: idp.url,
    GATEWAY_ADMIN_TOKEN: ADMIN_TOKEN,
    WALLET_IDENTITY_BINDING_TENANT: 'custody-inventory-requests-test',
    WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE: identityPrivateKeyFile,
    WALLET_CUSTODY_INVENTORY_FILE: inventoryFile,
    WALLET_CUSTODY_INVENTORY_PUBLIC_KEY_FILE: inventoryPublicKeyFile,
  });
  pg = await startPostgres();

  const index = await import('../src/index.js');
  poolModule = await import('../src/db/pool.js');
  app = await index.buildApp();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await poolModule?.closePool();
  await pg?.stop();
  await idp?.stop();
  if (inventoryDir) rmSync(inventoryDir, { recursive: true, force: true });
}, 120_000);

describe('GET /v1/admin/custody-inventory/requests', () => {
  it('refuses a request without the administrator bearer token', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/admin/custody-inventory/requests',
    });
    expect(response.statusCode).toBe(401);
  });

  it('lists generation, signing, and admitted custody requests exactly once', async () => {
    await poolModule.query(
      `insert into account_provisioning (user_id, kind, evm_key_id, evm_key_owner)
       values ($1, 'standard', $2, $3)`,
      [USER_ID, KEY_ID, USER_ID]
    );

    const get = () =>
      app.inject({
        method: 'GET',
        url: '/v1/admin/custody-inventory/requests',
        headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      });

    let response = await get();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      inventory_sequence: '1',
      count: 1,
      inventory_requests: [
        {
          key_id: KEY_ID,
          epoch: 0,
          curve: 'secp256k1',
          public_key: '',
          owner: USER_ID,
          operations: ['generate'],
        },
      ],
    });

    writeInventory([
      {
        key_id: KEY_ID,
        epoch: 0,
        curve: 'secp256k1',
        public_key: '',
        owner: USER_ID,
        operations: ['generate'],
      },
    ]);
    await poolModule.query(
      `update account_provisioning
          set evm_public_key = $2, evm_key_epoch = 7
        where user_id = $1 and kind = 'standard'`,
      [USER_ID, PUBLIC_KEY]
    );

    response = await get();
    expect(response.json()).toMatchObject({
      inventory_sequence: '2',
      count: 1,
      inventory_requests: [
        {
          key_id: KEY_ID,
          epoch: 7,
          curve: 'secp256k1',
          public_key: PUBLIC_KEY.toLowerCase(),
          owner: USER_ID,
          operations: ['sign', 'refresh'],
        },
      ],
    });

    writeInventory([
      {
        key_id: KEY_ID,
        epoch: 7,
        curve: 'secp256k1',
        public_key: PUBLIC_KEY.toLowerCase(),
        owner: USER_ID,
        operations: ['sign', 'refresh'],
      },
    ]);
    response = await get();
    expect(response.json()).toMatchObject({
      inventory_sequence: '3',
      count: 0,
      inventory_requests: [],
    });
  });
});

describe('GET /v1/admin/custody-inventory', () => {
  async function inventoryDocumentRouteRefusesWithoutAdministratorToken(): Promise<void> {
    for (const headers of [{}, { authorization: `Bearer ${randomBytes(32).toString('hex')}` }]) {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/admin/custody-inventory',
        headers,
      });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: 'unauthorized' });
      expect(response.body).not.toContain(readFileSync(inventoryFile, 'utf8'));
    }
  }
  test(
    inventoryDocumentRouteRefusesWithoutAdministratorToken.name,
    inventoryDocumentRouteRefusesWithoutAdministratorToken
  );

  async function inventoryDocumentRouteGivesSequenceAndToken(): Promise<void> {
    const token = readFileSync(inventoryFile, 'utf8');
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as {
      sequence: string;
    };
    const response = await app.inject({
      method: 'GET',
      url: '/v1/admin/custody-inventory',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ sequence: claims.sequence, token });
  }
  test(inventoryDocumentRouteGivesSequenceAndToken.name, inventoryDocumentRouteGivesSequenceAndToken);

  async function inventoryDocumentRouteRefusesAnUnusableDocument(): Promise<void> {
    const token = readFileSync(inventoryFile, 'utf8');
    writeFileSync(inventoryFile, 'invalid inventory');
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/v1/admin/custody-inventory',
        headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'custody_authority_unavailable' });
      expect(response.headers['cache-control']).toBe('no-store');
    } finally {
      writeFileSync(inventoryFile, token);
    }
  }
  test(
    inventoryDocumentRouteRefusesAnUnusableDocument.name,
    inventoryDocumentRouteRefusesAnUnusableDocument
  );
});


describe('inventory request wait', () => {
  let endpoint: string;
  let db: typeof import('../src/db/custodyInventory.js');
  const headers = { authorization: `Bearer ${ADMIN_TOKEN}` };
  const get = (wait = 5, signal?: AbortSignal) =>
    fetch(`${endpoint}?wait=${wait}`, { headers, signal }).then(async response => ({
      status: response.status,
      wait: response.headers.get('Inventory-Wait'),
      body: await response.json(),
    }));

  beforeAll(async () => {
    db = await import('../src/db/custodyInventory.js');
    endpoint = (await app.listen({ port: 0 })) + '/v1/admin/custody-inventory/requests';
  });

  async function store() {
    const user = randomUUID();
    const key = `wallet:${user}:standard:secp256k1:0`;
    await poolModule.query(
      `insert into account_provisioning (user_id, kind, evm_key_id) values ($1,'standard',$2)`,
      [user, key]
    );
    return { user, key };
  }

  it('authorizes before listening or reading', async () => {
    const read = vi.spyOn(db, 'loadInventoryProvisioning');
    try {
      const start = performance.now();
      expect((await fetch(endpoint + '?wait=5')).status).toBe(401);
      expect(performance.now() - start).toBeLessThan(1000);
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  it('waits on admitted keys and rereads after timeout for a missed signal', async () => {
    const read = vi.spyOn(db, 'loadInventoryProvisioning');
    const start = performance.now();
    const pending = get(0.4);
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      await read.mock.results[0]!.value;
      const { user, key } = await store();
      try {
        const result = await pending;
        expect(result.wait).toBe('1');
        expect(performance.now() - start).toBeGreaterThanOrEqual(380);
        expect(read).toHaveBeenCalledTimes(2);
        expect(result.body.inventory_requests[0].key_id).toBe(key);
        const immediate = performance.now();
        expect((await get()).body.count).toBe(1);
        expect(performance.now() - immediate).toBeLessThan(1000);
      } finally {
        await poolModule.query('delete from account_provisioning where user_id=$1', [user]);
      }
    } finally {
      read.mockRestore();
    }
  });

  it.each(['after read', 'between read and wait'])('answers under a second on commit %s', async when => {
    const load = db.loadInventoryProvisioning;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let ready!: () => void;
    const snapshot = new Promise<void>(resolve => { ready = resolve; });
    const read = vi.spyOn(db, 'loadInventoryProvisioning').mockImplementationOnce(async () => {
      const rows = await load();
      ready();
      if (when === 'between read and wait') await gate;
      return rows;
    });
    const pending = get();
    try {
      await snapshot;
      if (when === 'after read') await new Promise(resolve => setImmediate(resolve));
      const pool = poolModule.getPool();
      expect(pool.idleCount).toBe(pool.totalCount);
      const start = performance.now();
      const { user, key } = await store();
      try {
        db.notifyInventoryRequestCommitted();
        release();
        const result = await pending;
        expect(result.body.inventory_requests[0].key_id).toBe(key);
        expect(read).toHaveBeenCalledTimes(2);
        expect(performance.now() - start).toBeLessThan(1000);
      } finally {
        await poolModule.query('delete from account_provisioning where user_id=$1', [user]);
      }
    } finally {
      release();
      read.mockRestore();
    }
  });

  it('answers overflow immediately and releases a slot when the client goes away', async () => {
    const read = vi.spyOn(db, 'loadInventoryProvisioning');
    const client = new AbortController();
    const abandoned = get(5, client.signal).catch(error => error.name);
    const others = [get(), get(), get()];
    try {
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
      const start = performance.now();
      expect((await get()).body.count).toBe(0);
      expect(performance.now() - start).toBeLessThan(1000);
      client.abort();
      expect(await abandoned).toBe('AbortError');
      const resumed = performance.now();
      expect((await get(0.3)).body.count).toBe(0);
      expect(performance.now() - resumed).toBeGreaterThanOrEqual(280);
    } finally {
      client.abort();
      db.notifyInventoryRequestCommitted();
      await Promise.all(others);
      read.mockRestore();
    }
  });

  it('drains a held request at shutdown', async () => {
    const read = vi.spyOn(db, 'loadInventoryProvisioning');
    try {
      const pending = get();
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
      const start = performance.now();
      await app.close();
      expect((await pending).status).toBe(503);
      expect(performance.now() - start).toBeLessThan(1000);
    } finally {
      read.mockRestore();
    }
  });
});
