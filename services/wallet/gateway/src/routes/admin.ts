import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { env } from '../env.js';
import { query } from '../db/pool.js';
import { loadInventoryProvisioning, waitForInventoryRequestWake } from '../db/custodyInventory.js';
import { safeEqual } from '../crypto.js';
import {
  CustodyAuthorityError,
  CustodyInventoryConflictError,
  admitWalletInventory,
  currentWalletInventory,
  verifyWalletInventory,
  findWalletInventoryKey,
  loadWalletInventory,
  type WalletInventoryKey,
} from '../agent/authority.js';

export const CUSTODY_INVENTORY_PATH = '/v1/admin/custody-inventory';

export const LEGACY_IMPORT_PATH = '/v1/admin/legacy-import';
export const CUSTODY_INVENTORY_REQUESTS_PATH = '/v1/admin/custody-inventory/requests';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const LegacyImport = z
  .object({
    legacy_wallet_id: z.string().regex(UUID),
    user_id: z.string().regex(UUID),
    address: z.string().regex(/^0x[0-9a-f]{40}$/),
    kind: z.enum(['standard', 'funded']),
    chain_id: z.number().int().positive(),
    key_version: z.number().int().min(1).max(32_767),
    encrypted_private_key: z.string().refine((value) => value.trim().length > 0),
    attestor_key_id: z.string(),
    identity_key_id: z.string(),
    binding_state: z.literal('unbound'),
    custody: z.enum(['live', 'archived']),
    is_disabled: z.boolean(),
    disabled_reason: z.string().nullable(),
    created_at: z.string().datetime(),
  })
  .strict()
  .refine(
    (r) => r.attestor_key_id === `wallet:${r.legacy_wallet_id}:secp256k1`,
    'attestor_key_id does not match the wallet'
  )
  .refine(
    (r) => r.identity_key_id === `wallet:${r.legacy_wallet_id}:ed25519`,
    'identity_key_id does not match the wallet'
  )
  .refine(
    (r) => (r.kind === 'funded') === (r.custody === 'archived'),
    'funded wallets are archived and only funded wallets are'
  );

const InventoryRequestsQuery = z.object({
  wait: z.coerce.number().min(0).max(10).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

function authorized(req: FastifyRequest): boolean {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ') || !env.GATEWAY_ADMIN_TOKEN)
    return false;
  return safeEqual(header.slice('Bearer '.length).trim(), env.GATEWAY_ADMIN_TOKEN);
}

function importReceipt(r: z.infer<typeof LegacyImport>) {
  const record_sha256 = createHash('sha256')
    .update(
      JSON.stringify([
        r.legacy_wallet_id,
        r.user_id,
        r.address,
        r.kind,
        r.chain_id,
        r.key_version,
        r.encrypted_private_key,
        r.attestor_key_id,
        r.identity_key_id,
        r.binding_state,
        r.custody,
        r.is_disabled,
        r.disabled_reason,
        r.created_at,
      ])
    )
    .digest('hex');
  return { wallet_id: r.legacy_wallet_id, custody: r.custody, record_sha256 };
}

async function inventoryRequests(limit: number) {
  const inventory = loadWalletInventory();
  const rows = await loadInventoryProvisioning();
  const requests: WalletInventoryKey[] = [];
  const seen = new Set<string>();

  const admitted = (
    keyId: string,
    operation: WalletInventoryKey['operations'][number],
    owner: string
  ): boolean => findWalletInventoryKey(inventory, keyId, operation, owner) !== undefined;
  const add = (entry: WalletInventoryKey): void => {
    if (seen.has(entry.key_id) || requests.length >= limit) return;
    seen.add(entry.key_id);
    requests.push(entry);
  };
  const owner = (value: string | null, fallback: string): string => value ?? fallback;

  // Pending generations are exported before signing requests so an owner can
  // approve the key material in the order provisioning consumes it.
  for (const row of rows) {
    if (row.evm_key_id && !row.evm_public_key) {
      const keyOwner = owner(row.evm_key_owner, row.user_id);
      if (!admitted(row.evm_key_id, 'generate', keyOwner))
        add({
          key_id: row.evm_key_id,
          epoch: 0,
          curve: 'secp256k1',
          public_key: '',
          owner: keyOwner,
          operations: ['generate'],
        });
    }
    if (row.ed_key_id && !row.ed_public_key) {
      const keyOwner = owner(row.ed_key_owner, row.user_id);
      if (!admitted(row.ed_key_id, 'generate', keyOwner))
        add({
          key_id: row.ed_key_id,
          epoch: 0,
          curve: 'ed25519',
          public_key: '',
          owner: keyOwner,
          operations: ['generate'],
        });
    }
  }

  // Generated keys are exported with the durable public material and epoch
  // until the inventory admits both signing and refresh.
  for (const row of rows) {
    if (row.evm_key_id && row.evm_public_key && row.evm_key_epoch !== null) {
      const keyOwner = owner(row.evm_key_owner, row.user_id);
      if (!admitted(row.evm_key_id, 'sign', keyOwner))
        add({
          key_id: row.evm_key_id,
          epoch: row.evm_key_epoch,
          curve: 'secp256k1',
          public_key: row.evm_public_key.toLowerCase().replace(/^0x/, ''),
          owner: keyOwner,
          operations: ['sign', 'refresh'],
        });
    }
    if (row.ed_key_id && row.ed_public_key && row.ed_key_epoch !== null) {
      const keyOwner = owner(row.ed_key_owner, row.user_id);
      if (!admitted(row.ed_key_id, 'sign', keyOwner))
        add({
          key_id: row.ed_key_id,
          epoch: row.ed_key_epoch,
          curve: 'ed25519',
          public_key: row.ed_public_key.toLowerCase().replace(/^0x/, ''),
          owner: keyOwner,
          operations: ['sign', 'refresh'],
        });
    }
  }

  return { inventory_sequence: inventory.sequence, count: requests.length, inventory_requests: requests };
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get(CUSTODY_INVENTORY_PATH, async (req, reply) => {
    if (!authorized(req)) return reply.code(401).send({ error: 'unauthorized' });
    reply.header('Cache-Control', 'no-store');
    try {
      const current = currentWalletInventory();
      return reply.send({ sequence: current.inventory.sequence, token: current.token });
    } catch (error) {
      if (error instanceof CustodyAuthorityError)
        return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    }
  });

  app.post(CUSTODY_INVENTORY_PATH, { bodyLimit: 2_200_000 }, async (req, reply) => {
    if (!authorized(req)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = z
      .object({ token: z.string().min(1).max(2_097_152) })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_inventory' });
    try {
      verifyWalletInventory(parsed.data.token);
    } catch {
      return reply.code(400).send({ error: 'invalid_inventory' });
    }
    try {
      const result = await admitWalletInventory(parsed.data.token);
      if (!result.retained) {
        const { inventoryMemberCause } = await import('../attestor/client.js');
        let notAcknowledged = 0;
        for (const member of result.members) {
          if (!member.error) continue;
          notAcknowledged++;
          const cause = inventoryMemberCause(member);
          req.log.warn(
            {
              node_id: member.node_id,
              member_error: member.error,
              cause_category: cause?.category ?? null,
              cause_code: cause?.code ?? null,
              upstream_status: cause?.status ?? null
            },
            'inventory member did not acknowledge'
          );
        }
        req.log.warn(
          {
            sequence: result.sequence,
            members: result.members.length,
            acknowledged: result.members.length - notAcknowledged,
            not_acknowledged: notAcknowledged
          },
          'inventory publication not retained'
        );
      }
      return reply.code(result.retained ? 200 : 502).send({
        sequence: result.sequence,
        members: result.members,
      });
    } catch (error) {
      if (error instanceof CustodyAuthorityError || error instanceof CustodyInventoryConflictError)
        return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    }
  });

  const held = new Set<AbortController>();
  let closing = false;
  app.addHook('preClose', async () => {
    closing = true;
    for (const controller of held) controller.abort();
  });

  app.get(CUSTODY_INVENTORY_REQUESTS_PATH, async (req, reply) => {
    if (!authorized(req)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = InventoryRequestsQuery.safeParse(req.query ?? {});
    if (!parsed.success)
      return reply
        .code(400)
        .send({ error: 'invalid_query', issues: parsed.error.issues.map((i) => i.message) });

    reply.header('Cache-Control', 'no-store');
    reply.header('Inventory-Wait', '1');
    const { limit, wait } = parsed.data;
    const controller = wait && held.size < 4 && !closing ? new AbortController() : null;
    const cancel = () => controller?.abort();
    try {
      // Subscribe before querying. A commit during the read resolves the
      // promise even if we have not reached the await yet.
      let wake;
      if (controller) {
        held.add(controller);
        reply.raw.once('close', cancel);
        wake = waitForInventoryRequestWake(controller.signal, wait * 1000);
      }
      let list = await inventoryRequests(limit);
      if (wake && !list.count) {
        const reason = await wake;
        if (reason === 'aborted') {
          if (reply.raw.destroyed) return reply.hijack();
          return reply.code(503).send({ error: 'shutting_down' });
        }
        list = await inventoryRequests(limit);
      }
      return reply.send(list);
    } catch (error) {
      if (error instanceof CustodyAuthorityError)
        return reply.code(error.statusCode).send({ error: error.code });
      throw error;
    } finally {
      if (controller) {
        held.delete(controller);
        reply.raw.off('close', cancel);
        controller.abort();
      }
    }
  });

  app.post(LEGACY_IMPORT_PATH, async (req, reply) => {
    if (!authorized(req)) return reply.code(401).send({ error: 'unauthorized' });
    const parsed = LegacyImport.safeParse(req.body);
    if (!parsed.success)
      return reply
        .code(400)
        .send({ error: 'invalid_body', issues: parsed.error.issues.map((i) => i.message) });
    const r = parsed.data;
    if (r.chain_id !== env.HYPERPAXEER_CHAIN_ID)
      return reply.code(422).send({ error: 'wrong_chain' });
    const { rows } = await query<{ id: string }>(
      `insert into wallets (id, user_id, address, encrypted_private_key, key_version, chain_id, kind,
                            created_at, is_disabled, disabled_reason, attestor_key_id, binding_state, archived_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'unbound', case when $12 then now() end)
       on conflict do nothing
       returning id`,
      [
        r.legacy_wallet_id,
        r.user_id,
        r.address,
        r.encrypted_private_key,
        r.key_version,
        r.chain_id,
        r.kind,
        r.created_at,
        r.is_disabled,
        r.disabled_reason,
        r.attestor_key_id,
        r.custody === 'archived',
      ]
    );
    if (rows.length === 0) {
      const existing = await query<{ id: string }>(
        `select id from wallets
          where id = $1 and user_id = $2 and address = $3
            and encrypted_private_key = $4 and key_version = $5 and chain_id = $6 and kind = $7
            and created_at = $8::timestamptz and is_disabled = $9
            and disabled_reason is not distinct from $10::text
            and attestor_key_id = $11 and binding_state = 'unbound'
            and (archived_at is not null) = $12`,
        [
          r.legacy_wallet_id,
          r.user_id,
          r.address,
          r.encrypted_private_key,
          r.key_version,
          r.chain_id,
          r.kind,
          r.created_at,
          r.is_disabled,
          r.disabled_reason,
          r.attestor_key_id,
          r.custody === 'archived',
        ]
      );
      if (existing.rows.length === 0) return reply.code(409).send({ error: 'wallet_conflict' });
      return reply.code(409).send({ error: 'identical_replay', ...importReceipt(r) });
    }
    return reply.code(201).send({ status: 'inserted', ...importReceipt(r) });
  });
}
