import { DatabaseError, type PoolClient } from 'pg';
import type { FastifyRequest } from 'fastify';
import {
  keccak256,
  parseTransaction,
  serializeTransaction,
  type Hex,
  type TransactionSerializable,
} from 'viem';
import { env } from '../env.js';
import { CustodyAuthorityError } from '../agent/authority.js';
import { query } from '../db/pool.js';
import { removeRefusedSendReservation, SignatureRequestConflict } from '../db/signatureAccounting.js';
import { withWalletLock } from '../util/walletLock.js';
import {
  agentWalletUserId,
  findWalletByUserId,
  getMigrationAwareSigningAccountForRow,
  logSignature,
  type WalletRow,
} from '../db/wallets.js';
import {
  bindCustodyBudgetReservation,
  getPolicy,
  listRules,
  releaseBudget,
  releaseCustodyBudgetReservation,
  type PendingAgentSignature,
} from '../db/agents.js';
import { evaluateAgent, type AgentTxIntent } from '../policy/agent.js';
import {
  AttestorError,
  AttestorTokenError,
  AttestorReauthorizationRequired,
  attestorErrorBody,
  attestorErrorStatus,
  unsignedTransactionBytes,
} from '../attestor/client.js';
import { resolveGas } from '../chainReads.js';
import {
  NonceBelowLatestError,
  NonceOutstandingError,
  NonceUnresolvedError,
  broadcastReserved,
  nonceUnresolvedBody,
  type NonceLease,
} from '../nonce/store.js';
import {
  BroadcastOutcomeUnknownError,
  NonceConflictError,
  TransactionRejectedError,
  TransactionHeldError,
  outcomeUnknownBody,
  transactionHeldBody,
  sharedRpcPool,
  type SequencerReceiptResult,
} from '../rpc/pool.js';
import { BROADCAST_GRACE_MS } from '../chain.js';
import { PRECOMPILE_ADDRESSES, unservedPrecompileAt } from '../precompiles.js';

/**
 * Shared agent execution core.
 *
 * Every state-changing agent action funnels through here so the policy gate,
 * audit log, wallet-lock nonce serialisation, and budget-release-on-failure are
 * implemented EXACTLY once and reused by both the capability routes
 * (routes/agent.ts) and the precompile routes (routes/agentPrecompiles.ts).
 */

export type AgentCtx = NonNullable<FastifyRequest['agent']>;

export interface AgentTxInput {
  to?: `0x${string}`;
  value?: bigint;
  data?: Hex;
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce?: number;
  chainId?: number;
}

export interface AuditMeta {
  keyed?: boolean;
  request_hash: string;
  ip: string | null;
  user_agent: string | null;
}

export interface ExecResult {
  status: number;
  body: Record<string, unknown>;
}

/** Resolve an already provisioned dedicated agent wallet. */
export async function ensureAgentWallet(ctx: AgentCtx): Promise<WalletRow> {
  const userId = agentWalletUserId(ctx.did);
  const row = await findWalletByUserId(userId, 'agent');
  if (!row) throw new Error('agent_wallet_not_provisioned');
  return row;
}

/** Read the agent's wallet without provisioning. */
export async function getAgentWallet(did: string): Promise<WalletRow | null> {
  return findWalletByUserId(agentWalletUserId(did), 'agent');
}

export function custodyRefusal(error: unknown): ExecResult | null {
  if (error instanceof CustodyAuthorityError) {
    return {
      status: 503,
      body: { error: error.code, replication_pending: true, message: error.message },
    };
  }
  if (error instanceof AttestorReauthorizationRequired) {
    return {
      status: 409,
      body: {
        error: error.code,
        method: '/v1/sign',
        key_id: error.keyId,
        signing_request: error.request,
        digest_domain: 'PXW:AGENT-REQUEST:v1',
        authorization_endpoint: '/v1/agent/signing-authorizations',
        authorization_id_header: 'x-agent-attestor-authorization-id',
      },
    };
  }
  if (error instanceof NonceBelowLatestError) {
    return {
      status: 409,
      body: { error: 'nonce_below_latest', nonce: error.nonce, latest: error.latest },
    };
  }
  if (error instanceof NonceOutstandingError) {
    return { status: 409, body: { error: 'nonce_outstanding', nonce: error.nonce } };
  }
  if (error instanceof NonceUnresolvedError) {
    return { status: 503, body: nonceUnresolvedBody(error) };
  }
  if (error instanceof NonceConflictError) {
    if (error.consumed) {
      return {
        status: 409,
        body: {
          error: 'nonce_consumed',
          retry: 'prepare',
          nonce: error.nonce,
          member: error.member,
          members: error.members,
        },
      };
    }
    return {
      status: 409,
      body: {
        error: 'nonce_conflict',
        detail: error.message,
        retry: 'prepare',
        member: error.member,
        members: error.members,
      },
    };
  }
  if (error instanceof BroadcastOutcomeUnknownError) {
    return { status: 202, body: outcomeUnknownBody(error) };
  }
  if (error instanceof TransactionHeldError) {
    return { status: 202, body: transactionHeldBody(error) };
  }
  return error instanceof AttestorError
    ? { status: attestorErrorStatus(error), body: attestorErrorBody(error) }
    : null;
}

function viemTxParams(tx: AgentTxInput): {
  to?: `0x${string}`;
  value?: bigint;
  data?: Hex;
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce?: number;
} {
  const out: ReturnType<typeof viemTxParams> = {};
  if (tx.to) out.to = tx.to;
  if (tx.value !== undefined) out.value = tx.value;
  if (tx.data) out.data = tx.data;
  if (tx.gas !== undefined) out.gas = tx.gas;
  if (tx.maxFeePerGas !== undefined) out.maxFeePerGas = tx.maxFeePerGas;
  if (tx.maxPriorityFeePerGas !== undefined) out.maxPriorityFeePerGas = tx.maxPriorityFeePerGas;
  if (tx.nonce !== undefined) out.nonce = tx.nonce;
  return out;
}

function parseUnsignedAgentTransaction(encoded: string): ReturnType<typeof parseTransaction> {
  try {
    const raw = `0x${encoded}` as Hex;
    const offered = parseTransaction(raw);
    if (offered.type !== 'eip1559') throw new Error('EIP-1559 transaction required');
    const transaction = {
      ...offered,
      r: undefined,
      s: undefined,
      v: undefined,
      yParity: undefined,
    };
    if (
      raw !== serializeTransaction(transaction) &&
      raw !== unsignedTransactionBytes(transaction)
    ) {
      throw new Error('unsigned transaction required');
    }
    return transaction;
  } catch {
    throw new AttestorTokenError(
      'agent_authorization_mismatch',
      'the approved envelope is not an unsigned EIP-1559 transaction'
    );
  }
}

async function transactionForRequest(
  ctx: AgentCtx,
  wallet: WalletRow,
  tx: AgentTxInput,
  lease: NonceLease
): Promise<TransactionSerializable> {
  const params = viemTxParams(tx);
  const chainId = tx.chainId ?? env.HYPERPAXEER_CHAIN_ID;
  if (chainId !== wallet.chain_id || chainId !== env.HYPERPAXEER_CHAIN_ID) {
    throw new AttestorTokenError(
      'agent_authorization_mismatch',
      'transaction chain differs from the wallet'
    );
  }
  let expectedNonce: number;
  if (tx.nonce !== undefined) {
    await lease.reserveClientNonce(tx.nonce);
    expectedNonce = tx.nonce;
  } else {
    expectedNonce = await lease.next();
  }
  const approved = ctx.custody?.reauthorization;
  if (approved) {
    let offered: ReturnType<typeof parseTransaction>;
    try {
      const wire = JSON.parse(approved.body) as { kind?: unknown; transaction?: unknown };
      if (
        wire.kind !== 'evm_tx' ||
        typeof wire.transaction !== 'string' ||
        !/^[0-9a-f]+$/.test(wire.transaction)
      )
        throw new Error();
      offered = parseUnsignedAgentTransaction(wire.transaction);
    } catch {
      throw new AttestorTokenError(
        'agent_authorization_mismatch',
        'the approved envelope is not an unsigned EIP-1559 transaction'
      );
    }
    if (
      offered.type !== 'eip1559' ||
      offered.chainId !== chainId ||
      offered.nonce !== expectedNonce ||
      (offered.to?.toLowerCase() ?? null) !== (params.to?.toLowerCase() ?? null) ||
      (offered.value ?? 0n) !== (params.value ?? 0n) ||
      (offered.data?.toLowerCase() ?? '0x') !== (params.data?.toLowerCase() ?? '0x') ||
      offered.gas === undefined ||
      offered.maxFeePerGas === undefined ||
      offered.maxPriorityFeePerGas === undefined ||
      (params.gas !== undefined && offered.gas !== params.gas) ||
      (params.maxFeePerGas !== undefined && offered.maxFeePerGas !== params.maxFeePerGas) ||
      (params.maxPriorityFeePerGas !== undefined &&
        offered.maxPriorityFeePerGas !== params.maxPriorityFeePerGas) ||
      (offered.accessList?.length ?? 0) !== 0 ||
      offered.r !== undefined ||
      offered.s !== undefined
    ) {
      throw new AttestorTokenError(
        'agent_authorization_mismatch',
        'the approved transaction differs from the requested operation or current nonce'
      );
    }
    return {
      type: 'eip1559',
      chainId,
      nonce: expectedNonce,
      to: params.to,
      value: params.value ?? 0n,
      data: params.data,
      gas: offered.gas,
      maxFeePerGas: offered.maxFeePerGas,
      maxPriorityFeePerGas: offered.maxPriorityFeePerGas,
    };
  }
  const gasParams = await resolveGas({ from: wallet.address, ...params });
  return { ...params, ...gasParams, type: 'eip1559', chainId, nonce: expectedNonce };
}

interface AgentReservation {
  to_address: string | null;
  value_wei: string;
  chain_id: number;
  signed_evidence: Hex | null;
  tx_hash: Hex | null;
  created_at: Date;
  operation_hash: Hex;
}

async function findAgentReservation(walletId: string, requestHash: string) {
  const { rows } = await query<AgentReservation>(
    `select s.to_address, s.value_wei::text, s.chain_id, s.created_at,
            r.signed_evidence, r.tx_hash, r.operation_hash
       from wallet_signature_reservations r
       join wallet_signatures s on s.id = r.signature_id
      where r.wallet_id = $1 and r.kind = 'transaction' and r.request_hash = $2`,
    [walletId, requestHash]
  );
  return rows[0];
}

async function refundRefusedReplay(client: PoolClient, did: string, raw: Hex, hash: Hex): Promise<void> {
  const { r, s, v, yParity, ...unsigned } = parseTransaction(raw);
  const { rows } = await client.query<{ id: string }>(
    `select id from custody_budget_reservations
      where did = $1 and unsigned_transaction = $2 for update`,
    [did, unsignedTransactionBytes(unsigned)]
  );
  if (rows.length !== 1) {
    console.warn('[agent] expected one custody budget reservation for refused retry', { hash, count: rows.length });
    return;
  }
  try {
    await releaseCustodyBudgetReservation(rows[0]!.id, did, client);
  } catch (error) {
    // A database failure must roll back the whole replay. An unavailable
    // grant still permits freeing a definitively refused payment.
    if (error instanceof DatabaseError) throw error;
    console.warn('[agent] custody budget refund failed for refused retry', { hash });
  }
}

function matchesRequest(row: AgentReservation, tx: AgentTxInput, chainId: number): boolean {
  if (
    (row.to_address?.toLowerCase() ?? null) !== (tx.to?.toLowerCase() ?? null) ||
    BigInt(row.value_wei) !== (tx.value ?? 0n) ||
    row.chain_id !== chainId
  )
    return false;
  if (!row.signed_evidence) return true;
  const signed = parseTransaction(row.signed_evidence);
  return (
    (signed.data?.toLowerCase() ?? '0x') === (tx.data?.toLowerCase() ?? '0x') &&
    (tx.nonce === undefined || signed.nonce === tx.nonce) &&
    (tx.gas === undefined || signed.gas === tx.gas) &&
    (tx.maxFeePerGas === undefined || signed.maxFeePerGas === tx.maxFeePerGas) &&
    (tx.maxPriorityFeePerGas === undefined || signed.maxPriorityFeePerGas === tx.maxPriorityFeePerGas)
  );
}

const reusedKey: ExecResult = { status: 409, body: { error: 'idempotency_key_reused' } };

/** Resolve retries under the nonce lock before charging policy or asking custody to sign. */
export async function executeAgentTransaction(args: {
  ctx: AgentCtx;
  intent: AgentTxIntent;
  tx: AgentTxInput;
  broadcast: boolean;
  audit: AuditMeta;
  /** Human-readable op label for the audit log + response (e.g. 'scheduler.schedule'). */
  label?: string;
}): Promise<ExecResult> {
  const { ctx, intent, tx, broadcast, audit } = args;

  const precompile = unservedPrecompileAt(tx.to);
  if (precompile !== null) {
    return {
      status: 503,
      body: {
        error: 'precompile_not_served',
        precompile,
        address: PRECOMPILE_ADDRESSES[precompile],
      },
    };
  }

  const wallet = await getAgentWallet(ctx.did);
  if (!wallet) return { status: 409, body: { error: 'agent_wallet_not_provisioned' } };

  const chainId = tx.chainId ?? env.HYPERPAXEER_CHAIN_ID;
  const valueWei = tx.value ?? 0n;

  const recordTransactionSignature = async (txHash: Hex | null): Promise<void> => {
    await logSignature({
      user_id: wallet.user_id,
      wallet_id: wallet.id,
      address: wallet.address,
      kind: 'transaction',
      to_address: tx.to ?? null,
      value_wei: valueWei,
      chain_id: chainId,
      request_hash: audit.request_hash,
      tx_hash: txHash,
      ip: audit.ip,
      user_agent: audit.user_agent,
      principal_did: ctx.did,
    });
  };

  let txHash: Hex | null = null;
  let signedTx: Hex | null = null;
  let receipt: SequencerReceiptResult | null = null;
  let replayed = false;
  let broadcastDeadline = new Date(Date.now() + BROADCAST_GRACE_MS).toISOString();
  try {
    const signed = await withWalletLock<
      ExecResult | {
        raw: Hex | null;
        hash: Hex | null;
        error: unknown;
        receipt?: SequencerReceiptResult | null;
      }
    >(wallet.address, async (lease) => {
      const prior = await findAgentReservation(wallet.id, audit.request_hash);
      if (prior) {
        if (audit.keyed && !matchesRequest(prior, tx, chainId)) return reusedKey;
        const hash = prior.tx_hash ?? (prior.signed_evidence && keccak256(prior.signed_evidence));
        if (hash) {
          if (!audit.keyed) {
            return {
              status: 409,
              body: {
                error: 'equal_request_already_made',
                tx_hash: hash,
                message: 'An equal request was already made. Send a new idempotency_key to make it again.',
              },
            };
          }
          replayed = true;
          broadcastDeadline = new Date(prior.created_at.getTime() + BROADCAST_GRACE_MS).toISOString();
          if (!broadcast || !prior.signed_evidence) return { raw: prior.signed_evidence, hash, error: null };
          const raw = prior.signed_evidence;
          const readOutcome = async () => {
            const [held, seen] = await Promise.all([
              sharedRpcPool().sequencerReceipt(hash).catch(() => undefined),
              sharedRpcPool().lookupTransaction(hash, null).catch(() => undefined),
            ]);
            if ((held && held.rung !== 'submitted') || seen?.known) return 'known';
            return held === null && seen?.unreachable.length === 0 ? 'absent' : 'uncertain';
          };
          const before = await readOutcome();
          if (before === 'known') return { raw, hash, error: null };
          // The first send may never have reached the chain. The same bytes can only be paid once.
          txHash = hash;
          signedTx = raw;
          try {
            const { member, receipt } = await sharedRpcPool().sendRawTransactionVia(raw);
            await lease.track(parseTransaction(raw).nonce!, hash, member);
            return { raw, hash, error: null, receipt };
          } catch (error) {
            if (
              error instanceof TransactionRejectedError ||
              (error instanceof NonceConflictError && error.consumed)
            ) {
              // The original bytes may have landed between the first read and the refusal.
              const after = await readOutcome();
              if (after === 'known') return { raw, hash, error: null };
              if (before !== 'absent' || after !== 'absent') {
                // Keep the hash on the 502 instead of suggesting a fresh nonce.
                return { raw, hash: null, error: new Error(error.message) };
              }
              // Refund both charges and free the retry record in a single commit.
              await removeRefusedSendReservation(
                wallet.user_id,
                wallet.id,
                audit.request_hash,
                hash,
                (client) => refundRefusedReplay(client, ctx.did, raw, hash)
              );
              signedTx = null;
              txHash = null;
            }
            return { raw, hash: null, error };
          }
        }
      }

      let pendingSignature: PendingAgentSignature | undefined;
      if (ctx.custody?.reauthorization) {
        const wire = JSON.parse(ctx.custody.reauthorization.body) as {
          kind?: unknown;
          transaction?: unknown;
        };
        if (
          wire.kind === 'evm_tx' &&
          typeof wire.transaction === 'string' &&
          /^[0-9a-f]+$/.test(wire.transaction)
        ) {
          const transaction = parseUnsignedAgentTransaction(wire.transaction);
          const operationHash = keccak256(serializeTransaction(transaction));
          if (audit.keyed && prior && prior.operation_hash === operationHash &&
              (transaction.data?.toLowerCase() ?? '0x') !== (tx.data?.toLowerCase() ?? '0x'))
            return reusedKey;
          if (
            transaction.type === 'eip1559' &&
            transaction.chainId === (tx.chainId ?? wallet.chain_id) &&
            (transaction.to?.toLowerCase() ?? null) === (tx.to?.toLowerCase() ?? null) &&
            (transaction.value ?? 0n) === (tx.value ?? 0n) &&
            (transaction.data?.toLowerCase() ?? '0x') === (tx.data?.toLowerCase() ?? '0x')
          ) {
            pendingSignature = {
              requestHash: audit.request_hash,
              operationHash,
            };
          }
        }
      }
      // An unsigned reservation only has the hash of the full envelope. Check it
      // before policy, and reuse the prepared nonce if this is the second leg.
      let prepared: TransactionSerializable | undefined;
      if (prior && audit.keyed) {
        prepared = await transactionForRequest(ctx, wallet, tx, lease);
        if (prior.operation_hash !== keccak256(serializeTransaction(prepared))) {
          await lease.release(prepared.nonce!);
          return reusedKey;
        }
      }
      const [policy, rules] = await Promise.all([getPolicy(ctx.did), listRules(ctx.did)]);
      const decision = await evaluateAgent({
        principal: ctx.principal,
        policy,
        rules,
        intent,
        pendingSignature,
      });
      if (!decision.allow) {
        if (prepared) await lease.release(prepared.nonce!);
        return {
          status: 403,
          body: { error: decision.code, message: decision.message, ...decision.detail },
        };
      }
      let custodyBudgetReservationId: string | null = null;
      try {
        const account = await getMigrationAwareSigningAccountForRow(
          wallet,
          ctx.custody
            ? {
                scheme: 'agent_request',
                publicKey: ctx.principal.public_key,
                ...ctx.custody,
              }
            : undefined,
          undefined,
          undefined,
          {
            subject: ctx.did,
            route: ctx.custody?.origin.method ?? '/v1/agent',
            requestHash: audit.request_hash,
            requireRequestMatch: true,
          }
        );
        const transaction = prepared ?? await transactionForRequest(ctx, wallet, tx, lease);
        if (decision.reservedBudgetId && ctx.custody) {
          custodyBudgetReservationId = await bindCustodyBudgetReservation({
            did: ctx.did,
            budgetId: decision.reservedBudgetId,
            valueWei: decision.reservedValueWei,
            requestNonce: ctx.custody.origin.nonce,
            transaction,
          });
        }
        const raw = await account.signTransaction(transaction);
        signedTx = raw;
        if (!broadcast) {
          await recordTransactionSignature(null);
          await lease.track(transaction.nonce!, keccak256(raw), null);
          return { raw, hash: null, error: null };
        }
        txHash = keccak256(raw);
        const sent = await broadcastReserved(lease, transaction.nonce!, raw, (r) =>
          sharedRpcPool().sendRawTransactionVia(r)
        );
        if (
          sent.error instanceof TransactionRejectedError ||
          (sent.error instanceof NonceConflictError && sent.error.consumed)
        ) {
          await removeRefusedSendReservation(wallet.user_id, wallet.id, audit.request_hash, txHash);
          signedTx = null;
          txHash = null;
        } else {
          await recordTransactionSignature(txHash);
        }
        return { raw, ...sent };
      } catch (error) {
        if (signedTx === null && !(error instanceof AttestorReauthorizationRequired)) {
          await removeRefusedSendReservation(wallet.user_id, wallet.id, audit.request_hash, null);
        }
        throw error;
      } finally {
        // A challenge retains the unsigned policy row but returns this leg's grant.
        // Signed bytes with an uncertain outcome keep both charges.
        if (decision.reservedBudgetId && signedTx === null) {
          if (custodyBudgetReservationId)
            await releaseCustodyBudgetReservation(custodyBudgetReservationId, ctx.did);
          else await releaseBudget(decision.reservedBudgetId, decision.reservedValueWei);
        }
      }
    });
    if ('status' in signed) return signed;
    if (signed.error !== null) throw signed.error;
    txHash = signed.hash;
    signedTx = signed.raw;
    if (broadcast && txHash && env.CHAIN_RECEIPT_SOURCE === 'sequencer') {
      // A null receipt is already a completed read. Keep a replay's hash even during an outage.
      receipt = signed.receipt !== undefined
        ? signed.receipt
        : replayed
          ? await sharedRpcPool().sequencerReceipt(txHash).catch(() => null)
          : await sharedRpcPool().sequencerReceiptAfterBroadcast(txHash);
    }
  } catch (err) {
    if (err instanceof SignatureRequestConflict)
      return { status: 409, body: { error: 'transaction_reserved_by_another_request' } };
    const refused = custodyRefusal(err);
    if (refused) return refused;
    const detail = (err as Error).message;
    return {
      status: 502,
      body: {
        error: broadcast ? 'send_failed' : 'sign_failed',
        detail,
        ...(txHash ? { tx_hash: txHash, retry: 'poll_transaction', must_not_resubmit: true } : {}),
      },
    };
  }

  return {
    status: 200,
    body: broadcast
      ? {
          ...(replayed ? { replayed: true } : {}),
          tx_hash: txHash,
          address: wallet.address,
          chain_id: chainId,
          op: args.label ?? 'send',
          receipt,
          rung: receipt?.rung ?? 'submitted',
        }
      : {
          ...(replayed ? { replayed: true } : {}),
          signed_tx: signedTx,
          address: wallet.address,
          chain_id: chainId,
          op: args.label ?? 'sign',
          broadcast_deadline: broadcastDeadline,
        },
  };
}

/** Policy-gate + sign an EIP-191 personal message. */
export async function executeAgentMessage(args: {
  ctx: AgentCtx;
  message: string;
  audit: AuditMeta;
}): Promise<ExecResult> {
  const { ctx, message, audit } = args;
  const [policy, rules] = await Promise.all([getPolicy(ctx.did), listRules(ctx.did)]);
  const decision = await evaluateAgent({
    principal: ctx.principal,
    policy,
    rules,
    intent: { kind: 'message' },
  });
  if (!decision.allow) {
    return { status: 403, body: { error: decision.code, message: decision.message } };
  }

  const wallet = await ensureAgentWallet(ctx);
  let signature: Hex;
  try {
    const account = await getMigrationAwareSigningAccountForRow(
      wallet,
      ctx.custody
        ? { scheme: 'agent_request', publicKey: ctx.principal.public_key, ...ctx.custody }
        : undefined,
      undefined,
      undefined,
      {
        subject: ctx.did,
        route: ctx.custody?.origin.method ?? '/v1/agent',
        requestHash: audit.request_hash,
      }
    );
    signature = await account.signMessage({ message });
  } catch (err) {
    const refused = custodyRefusal(err);
    if (refused) return refused;
    return { status: 502, body: { error: 'sign_failed', detail: (err as Error).message } };
  }

  await logSignature({
    user_id: wallet.user_id,
    wallet_id: wallet.id,
    address: wallet.address,
    kind: 'message',
    request_hash: audit.request_hash,
    ip: audit.ip,
    user_agent: audit.user_agent,
    principal_did: ctx.did,
  });

  return { status: 200, body: { signature, address: wallet.address } };
}

/** Policy-gate + sign EIP-712 typed data. */
export async function executeAgentTypedData(args: {
  ctx: AgentCtx;
  typedData: Record<string, unknown>;
  audit: AuditMeta;
}): Promise<ExecResult> {
  const { ctx, typedData, audit } = args;
  const [policy, rules] = await Promise.all([getPolicy(ctx.did), listRules(ctx.did)]);
  const decision = await evaluateAgent({
    principal: ctx.principal,
    policy,
    rules,
    intent: { kind: 'typed_data' },
  });
  if (!decision.allow) {
    return { status: 403, body: { error: decision.code, message: decision.message } };
  }

  const wallet = await ensureAgentWallet(ctx);
  let signature: Hex;
  try {
    const account = await getMigrationAwareSigningAccountForRow(
      wallet,
      ctx.custody
        ? { scheme: 'agent_request', publicKey: ctx.principal.public_key, ...ctx.custody }
        : undefined,
      undefined,
      undefined,
      {
        subject: ctx.did,
        route: ctx.custody?.origin.method ?? '/v1/agent',
        requestHash: audit.request_hash,
      }
    );
    // viem validates the typed-data shape; a malformed payload throws here.
    signature = await account.signTypedData(
      typedData as Parameters<typeof account.signTypedData>[0]
    );
  } catch (err) {
    const refused = custodyRefusal(err);
    if (refused) return refused;
    return {
      status: 400,
      body: { error: 'sign_typed_data_failed', detail: (err as Error).message },
    };
  }

  await logSignature({
    user_id: wallet.user_id,
    wallet_id: wallet.id,
    address: wallet.address,
    kind: 'typed_data',
    request_hash: audit.request_hash,
    ip: audit.ip,
    user_agent: audit.user_agent,
    principal_did: ctx.did,
  });

  return { status: 200, body: { signature, address: wallet.address } };
}
