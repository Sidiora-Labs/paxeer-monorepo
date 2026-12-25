import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { keccak256, parseTransaction, type Hex } from 'viem';
import { requireAuth } from '../middleware/auth.js';
import { ownsPrincipal } from '../middleware/principal.js';
import { parseDid } from '../auth/did.js';
import { hyperPaxeer } from '../chain.js';
import { env } from '../env.js';
import { withWalletLock } from '../util/walletLock.js';
import {
  addBudget,
  addRule,
  addRulesBatch,
  deactivateBudget,
  deleteRule,
  findPrincipal,
  getPolicy,
  listActiveBudgets,
  listPrincipalsByOwner,
  listRules,
  releasePrincipal,
  setPrincipalFrozen,
  upsertPolicy,
  type AgentPrincipalRow,
  type PolicyPatch,
} from '../db/agents.js';
import {
  agentWalletUserId,
  archivedWalletGuard,
  findWalletByUserId,
  getMigrationAwareSigningAccountForRow,
  logSignature,
  type WalletRow,
} from '../db/wallets.js';
import { encodeErc20Transfer, getErc20Balance, getNativeBalance } from '../chainReads.js';
import {
  NonceConflictError,
  RpcResponseError,
  RpcUnavailableError,
  sharedRpcPool,
  TransactionRejectedError,
} from '../rpc/pool.js';
import { broadcastReserved } from '../nonce/store.js';
import { getPool, query } from '../db/pool.js';
import { removeRefusedSendReservation } from '../db/signatureAccounting.js';
import { CustodyAuthorityError, publishCustodyAuthority } from '../agent/authority.js';
import { AttestorError, attestorErrorBody, attestorErrorStatus } from '../attestor/client.js';
import { effectivePolicy } from '../policy/agent.js';
import { custodyRefusal as agentCustodyRefusal } from './agentExec.js';
import {
  BudgetBody,
  FundAgentBody,
  PolicyPatchBody,
  RuleBody,
  RuleBatchBody,
  SweepBody,
} from '../schemas/agent.js';
import { SendTxHeaders } from '../schemas/tx.js';
import { lockSubject, ProvisionError } from '../provision/state.js';

const custodyRefusal: typeof agentCustodyRefusal = agentCustodyRefusal;

/**
 * Owner control plane.
 *
 * Authed with the owner's human Supabase JWT (requireAuth → req.user). Every
 * route operates on an agent the caller OWNS — ownership = the principal's
 * owner_user_id equals the caller's user id (see ownsPrincipal). This is the
 * surface where an owner adjusts the leash (policy/rules/budgets), funds and
 * sweeps the agent wallet, and hits the freeze kill switch.
 */

function hashRequest(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function ownerRequestHash(
  req: FastifyRequest,
  route: 'fund' | 'sweep',
  did: string
): { hash: string; keyed: boolean } {
  const key = SendTxHeaders.safeParse(req.headers).data?.['idempotency-key'];
  return {
    hash: key === undefined ? hashRequest(req.body) : hashRequest({ route, did, key }),
    keyed: key !== undefined,
  };
}

interface ExistingOwnerReservation {
  to_address: string | null;
  value_wei: string;
  signed_evidence: Hex | null;
  tx_hash: Hex | null;
}

async function findOwnerReservation(
  wallet: WalletRow,
  requestHash: string,
  args: { to: `0x${string}`; value?: bigint; data?: Hex }
): Promise<{ hash: Hex; replayed: true } | null> {
  const { rows } = await query<ExistingOwnerReservation>(
    `select s.to_address, s.value_wei::text, r.signed_evidence, r.tx_hash
       from wallet_signature_reservations r
       join wallet_signatures s on s.id = r.signature_id
      where r.wallet_id = $1 and r.kind = 'transaction' and r.request_hash = $2`,
    [wallet.id, requestHash]
  );
  const row = rows[0];
  if (!row) return null;
  const matches =
    row.to_address?.toLowerCase() === args.to.toLowerCase() &&
    BigInt(row.value_wei) === (args.value ?? 0n) &&
    (row.signed_evidence === null || (() => {
      const tx = parseTransaction(row.signed_evidence);
      return (
        (tx.to?.toLowerCase() ?? null) === args.to.toLowerCase() &&
        (tx.value ?? 0n) === (args.value ?? 0n) &&
        (tx.data?.toLowerCase() ?? '0x') === (args.data?.toLowerCase() ?? '0x')
      );
    })());
  if (!matches) throw new Error('signature accounting reservation cannot be retargeted');
  const hash = row.signed_evidence ? keccak256(row.signed_evidence) : row.tx_hash;
  return hash ? { hash, replayed: true } : null;
}

/** The chain refused these bytes for good: rejected, or their nonce went to another transaction on every node. */
function neverPaid(error: unknown): boolean {
  return (
    error instanceof TransactionRejectedError ||
    (error instanceof NonceConflictError && error.consumed)
  );
}

const insufficientFunds = /insufficient funds|out\s*of\s*funds|exceeds transaction sender account balance/i;

// Only pre-signing reads may use node text to establish a refusal. After signing
// the pool must positively identify a TransactionRejectedError.
class OwnerPreparationError extends Error {
  constructor(readonly rpc: RpcResponseError | RpcUnavailableError) {
    super(rpc.message, { cause: rpc });
  }
}

function ownerSendFailure(req: FastifyRequest, reply: FastifyReply, err: unknown) {
  if (err instanceof CustodyAuthorityError)
    return reply.code(503).send({ error: err.code, replication_pending: true });
  if (err instanceof AttestorError)
    return reply.code(attestorErrorStatus(err)).send(attestorErrorBody(err));
  const refusal = custodyRefusal(err);
  if (refusal) {
    const body = { ...refusal.body };
    delete body.outcome_url;
    return reply.code(refusal.status).send(body);
  }

  const route = req.routeOptions.url;
  if (err instanceof OwnerPreparationError || err instanceof TransactionRejectedError) {
    const rpc = err instanceof OwnerPreparationError ? err.rpc : err;
    req.log.warn(
      { route, message: sharedRpcPool().simulationLogMessage(rpc.message) },
      'owner transfer refused'
    );
    if (rpc instanceof RpcUnavailableError)
      return reply.code(503).send({
        error: 'rpc_unavailable',
        message: 'RPC nodes unavailable. Please try again.',
      });

    const shortfall = insufficientFunds.test(rpc.message);
    const code = err instanceof TransactionRejectedError ? 'send_rejected' : 'simulation_failed';
    return reply.code(422).send({
      error: shortfall ? 'insufficient_funds' : code,
      message: shortfall
        ? 'Nothing was sent. The wallet needs enough PAX for the amount and the network fee.'
        : 'Nothing was sent. The network rejected this transfer.',
    });
  }
  req.log.error({ err, route }, 'owner transfer failed');
  return reply.code(502).send({ error: 'send_failed', detail: (err as Error).message });
}

async function replicateOwnerMutation(reply: FastifyReply): Promise<boolean> {
  try {
    await publishCustodyAuthority();
    return true;
  } catch (error) {
    if (!(error instanceof CustodyAuthorityError)) throw error;
    void reply
      .code(503)
      .send({ error: error.code, replication_pending: true, mutation_recorded: true });
    return false;
  }
}

function noSuchAgent(reply: FastifyReply) {
  return reply.code(404).send({ error: 'not_found', message: 'no such agent' });
}

/** Resolve + authorise the :did param. Sends the error reply + returns null on failure. */
async function loadOwned(
  req: FastifyRequest,
  reply: FastifyReply
): Promise<AgentPrincipalRow | null> {
  const { did } = req.params as { did: string };
  if (!parseDid(did)) {
    void reply.code(400).send({ error: 'malformed_did' });
    return null;
  }
  const principal = await findPrincipal(did);
  if (!principal) {
    void reply.code(404).send({ error: 'not_found', message: 'no such agent' });
    return null;
  }
  if (!ownsPrincipal(req, principal)) {
    void reply.code(403).send({ error: 'forbidden', message: 'you do not own this agent' });
    return null;
  }
  return principal;
}

/** Sign + broadcast a transfer from an owned wallet row (owner privileged path). */
async function sendFromWallet(
  wallet: WalletRow,
  args: { to: `0x${string}`; value?: bigint; data?: Hex },
  token: string,
  request: FastifyRequest,
  activityPrincipalDid: string,
  requestHash: string,
  lookupExisting: boolean
): Promise<{ hash: Hex; replayed: boolean }> {
  const outcome = await withWalletLock(wallet.address, async (lease) => {
    const prior = lookupExisting ? await findOwnerReservation(wallet, requestHash, args) : null;
    if (prior) return { hash: prior.hash, replayed: true, error: null } as const;
    const account = await getMigrationAwareSigningAccountForRow(
      wallet,
      { scheme: 'supabase_jwt', token },
      undefined,
      undefined,
      {
        subject: request.user!.id,
        route: request.url.split('?')[0]!,
        requestHash,
        activityPrincipalDid,
      }
    );
    let signedHash: Hex | null = null;
    let phase: 'estimate' | 'nonce' | 'sign' = 'estimate';
    try {
      const gas = await sharedRpcPool().prepareGas({
        from: wallet.address,
        to: args.to,
        value: args.value,
        data: args.data,
      });
      phase = 'nonce';
      const nonce = await lease.next();
      phase = 'sign';
      const raw = await account.signTransaction({
        type: 'eip1559',
        chainId: hyperPaxeer.id,
        nonce,
        to: args.to,
        value: args.value ?? 0n,
        data: args.data,
        ...gas,
      });
      signedHash = keccak256(raw);
      const sent = await broadcastReserved(lease, nonce, raw, (r) =>
        sharedRpcPool().sendRawTransactionVia(r)
      );
      if (neverPaid(sent.error))
        await removeRefusedSendReservation(wallet.user_id, wallet.id, requestHash, signedHash);
      return { ...sent, replayed: false } as const;
    } catch (error) {
      // Nothing was signed, so nothing can be paid: the same key may ask again.
      if (signedHash === null) {
        if (phase === 'sign')
          await removeRefusedSendReservation(wallet.user_id, wallet.id, requestHash, null);
        if (error instanceof RpcUnavailableError) throw new OwnerPreparationError(error);
        if (
          phase === 'estimate' &&
          error instanceof RpcResponseError &&
          (error.code === 3 || /\brevert(?:ed)?\b/i.test(error.message) || insufficientFunds.test(error.message))
        ) {
          throw new OwnerPreparationError(error);
        }
      }
      throw error;
    }
  });
  if (outcome.error !== null) {
    throw outcome.error;
  }
  return { hash: outcome.hash!, replayed: outcome.replayed };
}

async function ownerReplayOutcome(
  hash: Hex,
  from: `0x${string}`,
  to: `0x${string}`
): Promise<{ status: 200 | 202; body: Record<string, unknown> }> {
  let receipt;
  try {
    receipt = await sharedRpcPool().sequencerReceipt(hash);
  } catch {
    receipt = null;
  }
  if (receipt === null)
    return {
      status: 202,
      body: {
        error: 'outcome_unknown',
        tx_hash: hash,
        from,
        to,
        retry: 'poll_receipt',
        poll: 'eth_getTransactionReceipt',
        must_not_resubmit: true,
      },
    };
  if (receipt.rung === 'submitted')
    return {
      status: 202,
      body: {
        status: 'held',
        tx_hash: hash,
        from,
        to,
        retry: 'poll_receipt',
        poll: 'eth_getTransactionReceipt',
        must_not_resubmit: true,
      },
    };
  return { status: 200, body: { tx_hash: hash, from, to, receipt, rung: receipt.rung } };
}

function validateRuleValue(subject: string, value: string): string | null {
  const v = value.toLowerCase();
  if (subject === 'selector') return /^0x[0-9a-f]{8}$/.test(v) ? v : null;
  return /^0x[0-9a-f]{40}$/.test(v) ? v : null;
}

export async function ownerRoutes(app: FastifyInstance): Promise<void> {
  // ── Inventory ───────────────────────────────────────────────────────────────

  app.get('/v1/agents', { preHandler: requireAuth }, async (req, reply) => {
    const principals = await listPrincipalsByOwner(req.user!.id);
    const agents = await Promise.all(
      principals.map(async (p) => {
        const [wallet, policy] = await Promise.all([
          findWalletByUserId(agentWalletUserId(p.did), 'agent'),
          getPolicy(p.did),
        ]);
        const eff = effectivePolicy(policy);
        return {
          did: p.did,
          label: p.label,
          is_frozen: p.is_frozen,
          mode: eff.mode,
          address: wallet?.address ?? null,
          created_at: p.created_at,
          last_seen_at: p.last_seen_at,
        };
      })
    );
    return reply.send({ agents });
  });

  app.get('/v1/agents/:did', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const [policy, rules, budgets, wallet] = await Promise.all([
      getPolicy(principal.did),
      listRules(principal.did),
      listActiveBudgets(principal.did),
      findWalletByUserId(agentWalletUserId(principal.did), 'agent'),
    ]);
    const eff = effectivePolicy(policy);
    const native = wallet ? await getNativeBalance(wallet.address).catch(() => null) : null;
    return reply.send({
      did: principal.did,
      label: principal.label,
      owner_user_id: principal.owner_user_id,
      is_frozen: principal.is_frozen,
      created_at: principal.created_at,
      last_seen_at: principal.last_seen_at,
      wallet: wallet
        ? {
            id: wallet.id,
            address: wallet.address,
            native_wei: native !== null ? native.toString() : null,
          }
        : null,
      policy: {
        mode: eff.mode,
        max_tx_value_wei: eff.maxTxValueWei.toString(),
        max_daily_value_wei: eff.maxDailyValueWei.toString(),
        rate_limit_per_min: eff.rateLimitPerMin,
        max_approve_wei: eff.maxApproveWei.toString(),
        allow_native_transfer: eff.allowNativeTransfer,
        withdrawal_allowlist_only: eff.withdrawalAllowlistOnly,
        daily_reset_utc_hour: eff.dailyResetUtcHour,
      },
      rules: rules.map((r) => ({
        id: r.id,
        effect: r.effect,
        subject: r.subject,
        value: r.value,
        max_value_wei: r.max_value_wei !== null ? r.max_value_wei.toString() : null,
        note: r.note,
      })),
      budgets: budgets.map((b) => ({
        id: b.id,
        target_contract: b.target_contract,
        token: b.token,
        cap_wei: b.cap_wei.toString(),
        spent_wei: b.spent_wei.toString(),
        remaining_wei: (b.cap_wei - b.spent_wei).toString(),
        expires_at: b.expires_at,
      })),
    });
  });

  // ── Policy ──────────────────────────────────────────────────────────────────

  app.put('/v1/agents/:did/policy', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const parsed = PolicyPatchBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    const p = parsed.data;

    const patch: PolicyPatch = {};
    if (p.mode !== undefined) patch.mode = p.mode;
    if (p.max_tx_value_wei !== undefined)
      patch.max_tx_value_wei = p.max_tx_value_wei === null ? null : BigInt(p.max_tx_value_wei);
    if (p.max_daily_value_wei !== undefined)
      patch.max_daily_value_wei =
        p.max_daily_value_wei === null ? null : BigInt(p.max_daily_value_wei);
    if (p.rate_limit_per_min !== undefined) patch.rate_limit_per_min = p.rate_limit_per_min;
    if (p.max_approve_wei !== undefined)
      patch.max_approve_wei = p.max_approve_wei === null ? null : BigInt(p.max_approve_wei);
    if (p.allow_native_transfer !== undefined)
      patch.allow_native_transfer = p.allow_native_transfer;
    if (p.withdrawal_allowlist_only !== undefined)
      patch.withdrawal_allowlist_only = p.withdrawal_allowlist_only;
    if (p.daily_reset_utc_hour !== undefined) patch.daily_reset_utc_hour = p.daily_reset_utc_hour;

    const updated = await upsertPolicy(principal.did, patch, req.user!.id, req.user!.id);
    if (!updated) return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    const eff = effectivePolicy(updated);
    return reply.send({
      did: principal.did,
      policy: {
        mode: eff.mode,
        max_tx_value_wei: eff.maxTxValueWei.toString(),
        max_daily_value_wei: eff.maxDailyValueWei.toString(),
        rate_limit_per_min: eff.rateLimitPerMin,
        max_approve_wei: eff.maxApproveWei.toString(),
        allow_native_transfer: eff.allowNativeTransfer,
        withdrawal_allowlist_only: eff.withdrawalAllowlistOnly,
        daily_reset_utc_hour: eff.dailyResetUtcHour,
      },
    });
  });

  // ── Kill switch ───────────────────────────────────────────────────────────

  app.post('/v1/agents/:did/freeze', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    if (!(await setPrincipalFrozen(principal.did, true, req.user!.id)))
      return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.send({ did: principal.did, is_frozen: true });
  });

  app.post('/v1/agents/:did/unfreeze', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    if (!(await setPrincipalFrozen(principal.did, false, req.user!.id)))
      return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.send({ did: principal.did, is_frozen: false });
  });

  app.post('/v1/agents/:did/release', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const userId = agentWalletUserId(principal.did);
    let unlock: () => Promise<void>;
    try {
      unlock = await lockSubject(getPool(), userId, 'agent');
    } catch (err) {
      if (err instanceof ProvisionError)
        return reply.code(err.status).send({ error: err.code, message: err.message });
      throw err;
    }

    try {
      // The public key and wallet can each be durable before the principal link.
      // Include archived wallets because their addresses may have received funds.
      const walletState = await query<{ wallet_present: boolean; provisioned_address: boolean }>(
        `select
           exists (select 1 from wallets where user_id = $1 and kind = 'agent') as wallet_present,
           exists (
             select 1 from account_provisioning
              where user_id = $1 and kind = 'agent'
                and (wallet_id is not null or evm_public_key is not null)
           ) as provisioned_address`,
        [userId]
      );
      if (walletState.rows[0]?.wallet_present || walletState.rows[0]?.provisioned_address)
        return reply.code(409).send({
          error: 'agent_has_wallet',
          message: 'This agent has a wallet. Revoke it instead.',
        });
      const released = await releasePrincipal(principal.did, req.user!.id);
      if (!released) {
        const current = await findPrincipal(principal.did);
        if (!current || current.owner_user_id !== req.user!.id)
          return noSuchAgent(reply);
        if (current.wallet_id !== null)
          return reply.code(409).send({
            error: 'agent_has_wallet',
            message: 'This agent has a wallet. Revoke it instead.',
          });
        return reply.code(409).send({
          error: 'agent_has_wallet',
          message: 'This agent has a wallet. Revoke it instead.',
        });
      }
    } finally {
      await unlock();
    }
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.send({ did: principal.did, released: true });
  });

  // ── Rules ─────────────────────────────────────────────────────────────────

  app.get('/v1/agents/:did/rules', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const rules = await listRules(principal.did);
    return reply.send({
      did: principal.did,
      rules: rules.map((r) => ({
        id: r.id,
        effect: r.effect,
        subject: r.subject,
        value: r.value,
        max_value_wei: r.max_value_wei !== null ? r.max_value_wei.toString() : null,
        note: r.note,
      })),
    });
  });

  app.post('/v1/agents/:did/rules', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const parsed = RuleBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    const value = validateRuleValue(parsed.data.subject, parsed.data.value);
    if (!value) {
      return reply.code(400).send({
        error: 'invalid_rule_value',
        message: `value must be a ${parsed.data.subject === 'selector' ? '4-byte selector' : '20-byte address'}`,
      });
    }
    const rule = await addRule({
      did: principal.did,
      effect: parsed.data.effect,
      subject: parsed.data.subject,
      value,
      maxValueWei: parsed.data.max_value_wei != null ? BigInt(parsed.data.max_value_wei) : null,
      note: parsed.data.note ?? null,
      createdBy: req.user!.id,
    }, req.user!.id);
    if (!rule) return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.code(201).send({
      rule: {
        id: rule.id,
        effect: rule.effect,
        subject: rule.subject,
        value: rule.value,
        max_value_wei: rule.max_value_wei !== null ? rule.max_value_wei.toString() : null,
        note: rule.note,
      },
    });
  });

  app.post('/v1/agents/:did/rules/batch', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const batch = RuleBatchBody.safeParse(req.body);
    if (!batch.success)
      return reply.code(400).send({ error: 'invalid_body', issues: batch.error.issues });

    const rules: Parameters<typeof addRule>[0][] = [];
    for (const [index, entry] of batch.data.rules.entries()) {
      const parsed = RuleBody.safeParse(entry);
      if (!parsed.success)
        return reply.code(400).send({ error: 'invalid_body', index, issues: parsed.error.issues });
      const value = validateRuleValue(parsed.data.subject, parsed.data.value);
      if (!value) {
        return reply.code(400).send({
          error: 'invalid_rule_value',
          index,
          message: `value must be a ${parsed.data.subject === 'selector' ? '4-byte selector' : '20-byte address'}`,
        });
      }
      const rule = parsed.data;
      rules.push({
        did: principal.did,
        effect: rule.effect,
        subject: rule.subject,
        value,
        maxValueWei: rule.max_value_wei != null ? BigInt(rule.max_value_wei) : null,
        note: rule.note ?? null,
        createdBy: req.user!.id,
      });
    }

    const inserted = await addRulesBatch(rules, req.user!.id);
    if (!inserted) return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.code(201).send({
      did: principal.did,
      rules: inserted.map((rule) => ({
        id: rule.id,
        effect: rule.effect,
        subject: rule.subject,
        value: rule.value,
        max_value_wei: rule.max_value_wei !== null ? rule.max_value_wei.toString() : null,
        note: rule.note,
      })),
    });
  });

  app.delete('/v1/agents/:did/rules/:ruleId', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const { ruleId } = req.params as { ruleId: string };
    if (!/^\d+$/.test(ruleId)) return reply.code(400).send({ error: 'invalid_rule_id' });
    const ok = await deleteRule(principal.did, ruleId, req.user!.id);
    if (ok === null) return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.code(ok ? 200 : 404).send({ deleted: ok });
  });

  // ── Budgets ─────────────────────────────────────────────────────────────────

  app.get('/v1/agents/:did/budgets', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const budgets = await listActiveBudgets(principal.did);
    return reply.send({
      did: principal.did,
      budgets: budgets.map((b) => ({
        id: b.id,
        target_contract: b.target_contract,
        token: b.token,
        cap_wei: b.cap_wei.toString(),
        spent_wei: b.spent_wei.toString(),
        remaining_wei: (b.cap_wei - b.spent_wei).toString(),
        expires_at: b.expires_at,
      })),
    });
  });

  app.post('/v1/agents/:did/budgets', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const parsed = BudgetBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    const expiresAt = new Date(Date.now() + parsed.data.expires_in_seconds * 1000);
    const budget = await addBudget({
      did: principal.did,
      targetContract: parsed.data.target_contract ?? null,
      token: parsed.data.token ?? null,
      capWei: BigInt(parsed.data.cap_wei),
      expiresAt,
      createdBy: req.user!.id,
    }, req.user!.id);
    if (!budget) return noSuchAgent(reply);
    if (!(await replicateOwnerMutation(reply))) return;
    return reply.code(201).send({
      budget: {
        id: budget.id,
        target_contract: budget.target_contract,
        token: budget.token,
        cap_wei: budget.cap_wei.toString(),
        expires_at: budget.expires_at,
      },
    });
  });

  app.delete(
    '/v1/agents/:did/budgets/:budgetId',
    { preHandler: requireAuth },
    async (req, reply) => {
      const principal = await loadOwned(req, reply);
      if (!principal) return;
      const { budgetId } = req.params as { budgetId: string };
      if (!/^\d+$/.test(budgetId)) return reply.code(400).send({ error: 'invalid_budget_id' });
      const ok = await deactivateBudget(principal.did, budgetId, req.user!.id);
      if (ok === null)
        return noSuchAgent(reply);
      if (!(await replicateOwnerMutation(reply))) return;
      return reply.code(ok ? 200 : 404).send({ deactivated: ok });
    }
  );

  // ── Treasury: fund / sweep the agent wallet ─────────────────────────────────

  app.post('/v1/agents/:did/fund', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const parsed = FundAgentBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    const headers = SendTxHeaders.safeParse(req.headers);
    if (!headers.success)
      return reply.code(400).send({ error: 'invalid_body', issues: headers.error.issues });
    const { hash: requestHash, keyed } = ownerRequestHash(req, 'fund', principal.did);

    const ownerWallet = await findWalletByUserId(req.user!.id, 'standard');
    if (!ownerWallet) {
      return reply
        .code(400)
        .send({ error: 'no_owner_wallet', message: 'provision your standard wallet first' });
    }
    const agentWallet = await findWalletByUserId(agentWalletUserId(principal.did), 'agent');
    if (!agentWallet) {
      return reply
        .code(400)
        .send({ error: 'agent_wallet_missing', message: 'agent has not provisioned a wallet yet' });
    }
    const amount = BigInt(parsed.data.amount);

    let sent: { hash: Hex; replayed: boolean };
    try {
      if (!parsed.data.token) {
        sent = await sendFromWallet(
          ownerWallet,
          { to: agentWallet.address, value: amount },
          (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim(),
          req,
          principal.did,
          requestHash,
          keyed
        );
      } else {
        const data = encodeErc20Transfer(agentWallet.address, amount);
        sent = await sendFromWallet(
          ownerWallet,
          { to: parsed.data.token as `0x${string}`, value: 0n, data },
          (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim(),
          req,
          principal.did,
          requestHash,
          keyed
        );
      }
    } catch (err) {
      return ownerSendFailure(req, reply, err);
    }

    if (!sent.replayed) {
      await logSignature({
        user_id: req.user!.id,
        wallet_id: ownerWallet.id,
        address: ownerWallet.address,
        kind: 'transaction',
        to_address: parsed.data.token ?? agentWallet.address,
        value_wei: parsed.data.token ? 0n : amount,
        chain_id: env.HYPERPAXEER_CHAIN_ID,
        request_hash: requestHash,
        tx_hash: sent.hash,
        ip: req.ip,
        user_agent: (req.headers['user-agent'] as string | undefined) ?? null,
        principal_did: principal.did,
      });
    }
    if (sent.replayed) {
      const outcome = await ownerReplayOutcome(sent.hash, ownerWallet.address, agentWallet.address);
      return reply.code(outcome.status).send(outcome.body);
    }
    return reply.send({ tx_hash: sent.hash, from: ownerWallet.address, to: agentWallet.address });
  });

  app.post('/v1/agents/:did/sweep', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const parsed = SweepBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    const headers = SendTxHeaders.safeParse(req.headers);
    if (!headers.success)
      return reply.code(400).send({ error: 'invalid_body', issues: headers.error.issues });
    const { hash: requestHash, keyed } = ownerRequestHash(req, 'sweep', principal.did);

    const agentWallet = await findWalletByUserId(agentWalletUserId(principal.did), 'agent');
    if (!agentWallet) {
      return reply
        .code(400)
        .send({ error: 'agent_wallet_missing', message: 'agent has no wallet to sweep' });
    }

    if (parsed.data.to) {
      const refusal = await archivedWalletGuard({ address: parsed.data.to });
      if (refusal) return reply.code(refusal.status).send(refusal.body);
    }

    // Destination defaults to the owner's standard wallet.
    let dest = parsed.data.to as `0x${string}` | undefined;
    if (!dest) {
      const ownerWallet = await findWalletByUserId(req.user!.id, 'standard');
      if (!ownerWallet) {
        return reply.code(400).send({
          error: 'no_destination',
          message: 'provide `to` or provision your standard wallet',
        });
      }
      dest = ownerWallet.address;
    }
    const amount = BigInt(parsed.data.amount);

    let sent: { hash: Hex; replayed: boolean };
    try {
      if (!parsed.data.token) {
        sent = await sendFromWallet(
          agentWallet,
          { to: dest, value: amount },
          (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim(),
          req,
          principal.did,
          requestHash,
          keyed
        );
      } else {
        const data = encodeErc20Transfer(dest, amount);
        sent = await sendFromWallet(
          agentWallet,
          { to: parsed.data.token as `0x${string}`, value: 0n, data },
          (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim(),
          req,
          principal.did,
          requestHash,
          keyed
        );
      }
    } catch (err) {
      return ownerSendFailure(req, reply, err);
    }

    // Owner-privileged sweep: tag with principal_did for the agent's audit trail.
    if (!sent.replayed) {
      await logSignature({
        user_id: agentWallet.user_id,
        wallet_id: agentWallet.id,
        address: agentWallet.address,
        kind: 'transaction',
        to_address: parsed.data.token ?? dest,
        value_wei: parsed.data.token ? 0n : amount,
        chain_id: env.HYPERPAXEER_CHAIN_ID,
        request_hash: requestHash,
        tx_hash: sent.hash,
        ip: req.ip,
        user_agent: (req.headers['user-agent'] as string | undefined) ?? null,
        principal_did: principal.did,
      });
    }
    if (sent.replayed) {
      const outcome = await ownerReplayOutcome(sent.hash, agentWallet.address, dest);
      return reply.code(outcome.status).send(outcome.body);
    }
    return reply.send({ tx_hash: sent.hash, from: agentWallet.address, to: dest });
  });

  // ── Activity ─────────────────────────────────────────────────────────────────

  app.get('/v1/agents/:did/activity', { preHandler: requireAuth }, async (req, reply) => {
    const principal = await loadOwned(req, reply);
    if (!principal) return;
    const { rows } = await query<{
      kind: string;
      to_address: string | null;
      value_wei: string;
      tx_hash: string | null;
      created_at: string;
    }>(
      `select kind, to_address, value_wei::text, tx_hash, created_at
         from wallet_signatures
        where principal_did = $1
        order by created_at desc
        limit 100`,
      [principal.did]
    );
    return reply.send({ did: principal.did, events: rows });
  });
}
