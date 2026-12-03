import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { Writable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import type { Hex } from 'viem';
import type { RpcPool } from '../../src/rpc/pool.js';
import { startIdentityProvider } from './identity.js';
import { startPostgresEngine } from './postgres.js';

export async function openSendHarness(
  rpc: RpcPool,
  beforeRoutes?: (app: FastifyInstance) => Promise<void>
) {
  if (!process.env.PG_BIN_DIR) {
    const versions = readdirSync('/usr/lib/postgresql').filter((v) => /^\d+$/.test(v));
    versions.sort((a, b) => Number(b) - Number(a));
    if (!versions[0]) throw new Error('PostgreSQL server binaries are required');
    process.env.PG_BIN_DIR = `/usr/lib/postgresql/${versions[0]}/bin`;
  }
  const identity = await startIdentityProvider();
  const postgres = await startPostgresEngine();
  process.env.SUPABASE_URL = identity.url;
  process.env.DATABASE_URL = postgres.url;
  const { env } = await import('../../src/env.js');
  env.SUPABASE_URL = identity.url;
  env.DATABASE_URL = postgres.url;
  env.POLICY_MAX_TX_VALUE_WEI = 10n ** 24n;
  env.POLICY_MAX_DAILY_VALUE_WEI = 10n ** 25n;
  env.POLICY_RATE_LIMIT_PER_MINUTE = 1000;
  env.RATE_LIMIT_CLIENT_PER_MINUTE = 1000;
  env.RATE_LIMIT_ACCOUNT_PER_MINUTE = 1000;
  env.WALLET_MASTER_KEY = randomBytes(32).toString('base64');
  const database = await import('../../src/db/pool.js');
  await (await import('../../src/db/migrate.js')).runMigrations();
  const { NonceStore } = await import('../../src/nonce/store.js');
  const { signRoutes } = await import('../../src/routes/sign.js');
  const { HumanSendRecovery } = await import('../../src/routes/humanSendRecovery.js');
  const pool = database.getPool();
  const nonces = new NonceStore({
    pool,
    chainId: 125,
    pendingCount: (address) => rpc.getTransactionCount(address),
    lookupTransaction: (hash, member) => rpc.lookupTransaction(hash, member),
    lookupSequencerTransaction: (hash) => rpc.lookupSequencerTransaction(hash),
  });
  const logs: string[] = [];
  let app: FastifyInstance;
  const mount = async () => {
    app = Fastify({
      logger: {
        stream: new Writable({
          write(chunk, _encoding, done) {
            logs.push(String(chunk));
            done();
          },
        }),
      },
    });
    await beforeRoutes?.(app);
    await signRoutes(app, { pool, rpc, nonces, attestors: null });
    await app.ready();
  };
  await mount();
  return {
    get app() {
      return app;
    },
    pool,
    nonces,
    database,
    logs,
    identity,
    async wallet(privateKey: Hex = generatePrivateKey()) {
      const account = privateKeyToAccount(privateKey);
      const subject = randomUUID();
      const { encrypt, loadMasterKey } = await import('../../src/crypto.js');
      const encrypted = encrypt(
        Buffer.from(privateKey.slice(2), 'hex'),
        loadMasterKey(env.WALLET_MASTER_KEY)
      );
      const result = await pool.query<{ id: string }>(
        `insert into wallets(user_id,address,encrypted_private_key,key_version,chain_id,kind)
         values($1,$2,$3,$4,125,'standard') returning id`,
        [subject, account.address, encrypted.ciphertext, encrypted.version]
      );
      return {
        id: result.rows[0]!.id,
        subject,
        account,
        headers: { authorization: `Bearer ${await identity.mintUserToken(subject)}` },
      };
    },
    async restart() {
      await app.close();
      await mount();
    },
    async pause() {
      await app.close();
    },
    async resume() {
      await mount();
    },
    async reconcile() {
      await new HumanSendRecovery(app, pool, rpc).reconcile();
    },
    async stop() {
      await app.close();
      await database.closePool();
      await postgres.stop();
      await identity.stop();
    },
  };
}

export type SendHarness = Awaited<ReturnType<typeof openSendHarness>>;
export type SendWallet = Awaited<ReturnType<SendHarness['wallet']>>;
