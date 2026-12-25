import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  keccak256,
  recoverAddress,
  serializeSignature,
  serializeTransaction,
  type Hex,
  type TransactionSerializableEIP1559,
  type TypedDataDefinition,
} from 'viem';
import { requireAuth } from '../middleware/auth.js';
import { CustodyAuthorityError, requireInventoryKey } from '../agent/authority.js';
import {
  didFromPublicKey,
  mainAccountId,
  verifyEd25519 as verifyLxSignature,
} from '../provision/bind.js';
import {
  archivedWalletGuard,
  findArchivedWallet,
  WalletArchivedError,
  getMigrationAwareSigningAccountForRow,
  defaultWalletAttestors,
  usesAttestorCustody,
  loadWalletForSigning,
  logSignature,
  type SignatureLogInput,
  type SigningWallet,
} from '../db/wallets.js';
import { getPool, withTransaction } from '../db/pool.js';
import {
  bindHumanSignatureReservation,
  releaseSendSignatureReservations,
} from '../db/signatureAccounting.js';
import { evaluate, reserveHumanDailyValue } from '../policy/index.js';
import { env } from '../env.js';
import {
  AttestorError,
  AttestorSessionError,
  AttestorQuorumError,
  constructionDigest,
  splitSignature,
  type SignPayload,
  attestorErrorBody,
  attestorErrorStatus,
  type AttestorClient,
  type NodeAudit,
  type SignResult,
  type ActivityDisclosureWire,
  type ActivityApprovalWire,
  lxSigningPreimage,
} from '../attestor/client.js';
import {
  BroadcastOutcomeUnknownError,
  NonceConflictError,
  outcomeUnknownBody,
  transactionHeldBody,
  RpcPool,
  RpcResponseError,
  TransactionHeldError,
  RpcUnavailableError,
  TransactionRejectedError,
  sharedRpcPool,
  type SequencerReceiptResult,
} from '../rpc/pool.js';
import {
  NonceGapError,
  NonceSigningBusyError,
  type NonceLease,
  NonceBelowLatestError,
  NonceOutstandingError,
  NonceLockReleaseError,
  NonceStore,
  NonceUnresolvedError,
  broadcastReserved,
  nonceUnresolvedBody,
  sharedNonceStore,
} from '../nonce/store.js';
import { BROADCAST_GRACE_MS } from '../chain.js';
import {
  RateLimitedError,
  RateLimiter,
  rateLimitBody,
  recordSigningAudit,
  type AuditKind,
  type AuditPath,
} from '../audit.js';
import {
  SignTxBody,
  SendTxBody as SendTxSchema,
  SendTxHeaders,
  SignMessageBody,
  type TxRequest,
} from '../schemas/tx.js';

import {
  ApprovalRecovery,
  ApprovalRefused,
  approvalBinding,
  retainedSignature,
  signApprovalSession,
} from './approvalRecovery.js';

import { HumanSendRecovery } from './humanSendRecovery.js';

const SendTxBody = SendTxSchema;

export interface SignRoutesOptions {
  pool?: Pool;
  attestors?: AttestorClient | null;
  rpc?: RpcPool;
  nonces?: NonceStore;
  limiter?: RateLimiter;
}

const TypedDataField = z
  .object({ name: z.string().min(1).max(256), type: z.string().min(1).max(256) })
  .strict();

const TypedDataDocument = z
  .object({
    domain: z.record(z.string(), z.unknown()),
    types: z.record(z.string(), z.array(TypedDataField).max(256)),
    primaryType: z.string().min(1).max(256),
    message: z.record(z.string(), z.unknown()),
  })
  .strict();

export const SignTypedDataBody = z.union([
  z.object({ typedData: TypedDataDocument }).strict(),
  z.object({ typed_data: TypedDataDocument }).strict(),
]);

function hashRequest(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function sendRequestHash(key: string = randomUUID()): string {
  return hashRequest({ send: key });
}

function bearerToken(req: FastifyRequest): string {
  const header = req.headers.authorization ?? '';
  return header.slice('Bearer '.length).trim();
}

function defaultAttestors(): AttestorClient | null {
  return defaultWalletAttestors();
}

interface SignedValue {
  value: Hex;
  attestor: SignResult | null;
}

interface WalletSigner {
  path: AuditPath;
  address: `0x${string}`;
  signTransaction(tx: TransactionSerializableEIP1559): Promise<SignedValue>;
  signMessage(message: string): Promise<SignedValue>;
  signTypedData(td: TypedDataDefinition): Promise<SignedValue>;
}

async function walletSigner(
  sw: SigningWallet,
  attestors: AttestorClient | null,
  token: string,
  connection: PoolClient,
  context: { subject: string; route: string; requestHash: string }
): Promise<WalletSigner> {
  const account = await getMigrationAwareSigningAccountForRow(
    sw.row,
    { scheme: 'supabase_jwt', token },
    attestors,
    connection,
    { ...context, connection }
  );
  return {
    path: account.path,
    address: account.address,
    async signTransaction(tx) {
      const value = await account.signTransaction(tx);
      return { value, attestor: account.lastAttestorResult() };
    },
    async signMessage(message) {
      const value = await account.signMessage({ message });
      return { value, attestor: account.lastAttestorResult() };
    },
    async signTypedData(td) {
      const value = await account.signTypedData(td);
      return { value, attestor: account.lastAttestorResult() };
    },
  };
}

class RouteRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown>,
    readonly headers: Record<string, string> = {}
  ) {
    super(code);
    this.name = 'RouteRefusal';
  }
}

export const SEND_REFUSAL_MESSAGES = {
  nonce_gap: 'The supplied nonce is above the next available nonce.',
  nonce_used: 'The supplied nonce has already been used.',
  nonce_gap_pending: 'An earlier transaction is still being resolved.',
  insufficient_funds: 'The wallet does not have enough funds to send this transaction.',
  simulation_failed: 'The transaction could not be simulated successfully.',
  send_in_progress: 'A send is already in progress for this wallet.',
  send_failed: 'The transaction could not be sent.',
} as const;

export type SendRefusalCode = keyof typeof SEND_REFUSAL_MESSAGES;

function sendRefusalCode(reason: string): SendRefusalCode {
  if (Object.hasOwn(SEND_REFUSAL_MESSAGES, reason)) return reason as SendRefusalCode;
  if (reason === 'nonce_below_latest') return 'nonce_used';
  if (reason === 'nonce_unresolved' || reason === 'nonce_conflict') return 'nonce_gap_pending';
  if (reason === 'nonce_outstanding') return 'send_in_progress';
  return 'send_failed';
}

export function sendRefusalBody(
  reason: string,
  body: Record<string, unknown> = {}
): Record<string, unknown> {
  const code = sendRefusalCode(reason);
  const legacy = [
    'nonce_conflict',
    'nonce_unresolved',
    'nonce_below_latest',
    'nonce_outstanding',
    'send_rejected',
  ].includes(reason)
    ? reason
    : (code === 'send_failed' || code === 'insufficient_funds') &&
        body.legacy_code === 'send_rejected'
      ? 'send_rejected'
      : undefined;
  return {
    ...(legacy ? { legacy_code: legacy } : {}),
    error: code,
    message: SEND_REFUSAL_MESSAGES[code],
    ...(typeof body.expected_nonce === 'number' ? { expected_nonce: body.expected_nonce } : {}),
    ...(typeof body.supplied_nonce === 'number' && code === 'nonce_gap'
      ? { supplied_nonce: body.supplied_nonce }
      : {}),
    ...(typeof body.request_id === 'string' ? { request_id: body.request_id } : {}),
  };
}

interface SigningContext {
  sendTx?: TxRequest;
  attestorOnly?: boolean;
  requestId: string;
  subject: string;
  route: string;
  kind: AuditKind;
  requestHash: string;
  to?: string;
}

interface WalletStage {
  lease?: NonceLease;
  client: PoolClient;
  sw: SigningWallet;
  signer: WalletSigner;
}

interface Completed {
  status: number;
  body: Record<string, unknown>;
  decision: 'signed' | 'broadcast' | 'broadcast_failed';
  path: AuditPath;
  account: string;
  walletId: string;
  attestor: SignResult | null;
  txHash: string | null;
  nonce: number | null;
  reasonCode: string | null;
  signatureLog?: SignatureLogInput;
}

export async function signRoutes(
  app: FastifyInstance,
  opts: SignRoutesOptions = {}
): Promise<void> {
  const pool = opts.pool ?? getPool();
  const rpc = opts.rpc ?? sharedRpcPool();
  const nonces = opts.nonces ?? sharedNonceStore();
  const limiter =
    opts.limiter ??
    new RateLimiter({
      pool,
      clientPerMinute: env.RATE_LIMIT_CLIENT_PER_MINUTE,
      accountPerMinute: env.RATE_LIMIT_ACCOUNT_PER_MINUTE,
    });
  const attestors = opts.attestors !== undefined ? opts.attestors : defaultAttestors();
  await lxApprovalRoutes(app, pool, attestors, limiter);
  const humanSends = new HumanSendRecovery(app, pool, rpc);
  await humanSends.start();

  async function sequencerReceipt(hash: Hex, known?: SequencerReceiptResult | null) {
    try {
      const receipt =
        known === undefined ? await rpc.sequencerReceiptAfterBroadcast(hash) : known;
      return {
        status: 200,
        body: { receipt, rung: receipt === null ? ('submitted' as const) : receipt.rung },
      };
    } catch (error) {
      app.log.warn(
        { err: error, txHash: hash },
        'broadcast accepted but sequencer receipt unavailable'
      );
      return {
        status: 202,
        body: {
          error: 'sequencer_receipt_unavailable',
          rung: 'submitted' as const,
          retry: 'poll_receipt',
          poll: 'eth_getTransactionReceipt',
          must_not_resubmit: true,
        },
      };
    }
  }

  function requireQuorumWallet(
    sw: SigningWallet
  ): asserts sw is SigningWallet & { attestorKeyId: string } {
    if (
      !attestors ||
      !sw.attestorKeyId ||
      !usesAttestorCustody({
        migratedAt: sw.migratedAt,
        hasEnvelope: sw.row.encrypted_private_key !== null,
      })
    )
      throw new AttestorQuorumError(
        'attestor_custody_required',
        'this operation requires the original wallet attestor key'
      );
  }
  async function signConstruction(
    sw: SigningWallet,
    req: FastifyRequest,
    payload: SignPayload,
    digest: Hex,
    connection: PoolClient
  ) {
    return withTransaction(async (client) => {
      const current = await loadWalletForSigning(client, req.user!.id);
      if (
        !current ||
        current.row.id !== sw.row.id ||
        current.row.is_disabled ||
        current.attestorKeyId !== sw.attestorKeyId
      )
        throw new RouteRefusal(403, 'wallet_disabled', { error: 'WALLET_DISABLED' });
      sw = current;
      requireQuorumWallet(sw);
      const result = await attestors!.sign({
        keyId: sw.attestorKeyId,
        payload,
        authorisation: { scheme: 'supabase_jwt', token: bearerToken(req) },
      });
      const signature = serializeSignature(splitSignature(result));
      if (
        result.signedBytes.toLowerCase() !== digest.toLowerCase() ||
        (await recoverAddress({ hash: digest, signature })).toLowerCase() !==
          sw.row.address.toLowerCase()
      )
        throw new AttestorSessionError(
          'signer_mismatch',
          'quorum evidence differs from original owned wallet or construction'
        );
      return { result, signature };
    }, connection);
  }
  async function run(
    req: FastifyRequest,
    reply: FastifyReply,
    ctx: SigningContext,
    valueWei: bigint,
    work: (stage: WalletStage) => Promise<Completed>
  ): Promise<FastifyReply> {
    let account: string | null = null;
    let walletId: string | null = null;
    let path: AuditPath = 'none';
    const refuse = async (
      status: number,
      reasonCode: string,
      body: Record<string, unknown>,
      headers: Record<string, string> = {}
    ): Promise<FastifyReply> => {
      await recordSigningAudit(pool, {
        requestId: ctx.requestId,
        clientSubject: ctx.subject,
        account,
        walletId,
        route: ctx.route,
        kind: ctx.kind,
        path,
        decision: 'refused',
        reasonCode,
        requestHash: ctx.requestHash,
        sessionId: null,
        attestorAudit: [],
        txHash: null,
        nonce: null,
      });
      for (const [k, v] of Object.entries(headers)) void reply.header(k, v);
      return reply.code(status).send({
        ...(ctx.sendTx &&
        (Object.hasOwn(SEND_REFUSAL_MESSAGES, reasonCode) ||
          [
            'nonce_below_latest',
            'nonce_outstanding',
            'nonce_unresolved',
            'nonce_conflict',
            'internal',
          ].includes(reasonCode))
          ? sendRefusalBody(reasonCode, body)
          : body),
        request_id: ctx.requestId,
      });
    };

    if (ctx.to) {
      const archived = await archivedWalletGuard({ address: ctx.to });
      if (archived) return refuse(archived.status, 'wallet_archived', archived.body);
    }

    try {
      await limiter.consume('client', ctx.subject);
    } catch (err) {
      if (err instanceof RateLimitedError) {
        return refuse(429, 'rate_limited_client', rateLimitBody(err), {
          'retry-after': String(err.retryAfterSeconds),
        });
      }
      throw err;
    }

    const client = await pool.connect();
    let completed: Completed;
    let dailyReservationId: string | null = null;
    let signingStarted = false;
    let sending = null as string | null;
    let discard = false;
    let transactionOpen = false;
    try {
      let sw = await loadWalletForSigning(client, ctx.subject);
      if (!sw) {
        const archived = await findArchivedWallet(
          { userId: ctx.subject, kind: 'standard' },
          client
        );
        if (archived) {
          const { refusal } = new WalletArchivedError(archived.id, archived.address);
          throw new RouteRefusal(refusal.status, 'wallet_archived', refusal.body);
        }
        throw new RouteRefusal(404, 'no_wallet', {
          error: 'no_wallet',
          message: 'wallet not provisioned',
        });
      }
      account = sw.row.address;
      walletId = sw.row.id;
      path = usesAttestorCustody({
        migratedAt: sw.migratedAt,
        hasEnvelope: sw.row.encrypted_private_key !== null,
      })
        ? 'attestor'
        : 'envelope';
      if (sw.row.is_disabled) {
        throw new RouteRefusal(403, 'wallet_disabled', {
          error: 'WALLET_DISABLED',
          message: sw.row.disabled_reason ?? 'wallet disabled',
        });
      }
      try {
        await limiter.consume('account', sw.row.address, client);
      } catch (err) {
        if (err instanceof RateLimitedError) {
          throw new RouteRefusal(429, 'rate_limited_account', rateLimitBody(err), {
            'retry-after': String(err.retryAfterSeconds),
          });
        }
        throw err;
      }
      const execute = async (lease?: NonceLease): Promise<Completed> => {
        await client.query('BEGIN');
        transactionOpen = true;
        await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `human-sign:${ctx.subject}`,
        ]);
        sw = await loadWalletForSigning(client, ctx.subject);
        if (!sw || sw!.row.id !== walletId || sw!.row.is_disabled)
          throw new RouteRefusal(403, 'wallet_disabled', { error: 'WALLET_DISABLED' });
        const decision = await evaluate(
          { user_id: ctx.subject, value_wei: valueWei },
          client.query.bind(client)
        );
        if (!decision.allow) {
          throw new RouteRefusal(
            decision.code === 'POLICY_UNAVAILABLE' ? 503 : 403,
            `policy_${decision.code.toLowerCase()}`,
            { error: decision.code, message: decision.message }
          );
        }
        if (ctx.attestorOnly) requireQuorumWallet(sw);
        if (valueWei > 0n) {
          try {
            dailyReservationId = await reserveHumanDailyValue(client, {
              user_id: ctx.subject,
              wallet_id: sw!.row.id,
              address: sw!.row.address,
              kind: ctx.kind,
              to_address: ctx.to,
              value_wei: valueWei,
              chain_id: sw!.row.chain_id,
              request_hash: ctx.requestHash,
              ip: req.ip,
              user_agent: req.headers['user-agent'] ?? null,
            });
          } catch {
            throw new RouteRefusal(503, 'policy_unavailable', {
              error: 'POLICY_UNAVAILABLE',
              message: 'daily signing authority could not be reserved',
            });
          }
        }
        // This charge survives signing errors, uncertain broadcasts and process loss.
        await client.query('COMMIT');
        transactionOpen = false;
        sw = await loadWalletForSigning(client, ctx.subject);
        if (!sw || sw!.row.id !== walletId || sw!.row.is_disabled) {
          throw new RouteRefusal(403, 'wallet_disabled', { error: 'WALLET_DISABLED' });
        }
        if (ctx.attestorOnly) requireQuorumWallet(sw);
        const accountSigner = await walletSigner(sw, attestors, bearerToken(req), client, ctx);
        const signer: WalletSigner = {
          ...accountSigner,
          async signTransaction(tx) {
            signingStarted = true;
            if (dailyReservationId !== null) {
              dailyReservationId = await bindHumanSignatureReservation(
                {
                  user_id: ctx.subject,
                  wallet_id: sw!.row.id,
                  address: sw!.row.address,
                  kind: 'transaction',
                  request_hash: ctx.requestHash,
                  to_address: tx.to ?? null,
                  value_wei: tx.value ?? 0n,
                  chain_id: tx.chainId ?? sw!.row.chain_id,
                },
                keccak256(serializeTransaction(tx)),
                dailyReservationId,
                client
              );
            }
            const signed = await accountSigner.signTransaction(tx);
            if (dailyReservationId !== null) {
              const recorded = await client.query(
                'update wallet_signatures set tx_hash=$2 where id=$1 and wallet_id=$3',
                [dailyReservationId, keccak256(signed.value), sw!.row.id]
              );
              if (recorded.rowCount !== 1)
                throw new Error('daily reservation hash was not persisted');
            }
            if (ctx.sendTx) {
              const reservation = await client.query<{ signature_id: string }>(
                `select signature_id::text from wallet_signature_reservations
               where wallet_id=$1 and kind='transaction' and tx_hash=$2`,
                [sw!.row.id, keccak256(signed.value)]
              );
              const signatureId = reservation.rows[0]?.signature_id;
              if (!signatureId) throw new Error('send signature accounting is missing');
              await humanSends.hold(signatureId, client);
              sending = signatureId;
              await humanSends.retain(signatureId, signed.value, client);
            }
            return signed;
          },
        };
        try {
          return await work({ client, sw: sw!, signer, lease });
        } finally {
          if (sending !== null) discard = !(await humanSends.finished(sending, client));
        }
      };
      completed = ctx.sendTx
        ? await nonces.withSigningLock(client, sw.row.address, async (lease) => {
            await releaseSendSignatureReservations(ctx.subject, ctx.requestHash, client);
            const prior = await humanSends.findRequest(ctx.subject, ctx.requestHash, client);
            if (prior && prior.phase !== 'rejected' && prior.phase !== 'absent') {
              const hash = prior.evidence.tx_hash!;
              const receipt = await rpc.sequencerReceipt(hash).catch(() => null);
              const terminal = await humanSends.outcome(hash, ctx.subject);
              const pending =
                prior.phase === 'signed' && (receipt === null || receipt.rung === 'submitted');
              return {
                status: pending ? 202 : 200,
                body: {
                  address: sw!.row.address,
                  chain_id: sw!.row.chain_id,
                  ...(pending
                    ? {
                        ...(receipt?.rung === 'submitted'
                          ? { status: 'held' }
                          : { error: 'outcome_unknown' }),
                        tx_hash: hash,
                        nonce: prior.evidence.nonce,
                        ...(receipt && receipt.rung !== 'submitted'
                          ? { receipt, rung: receipt.rung }
                          : {}),
                        retry: 'poll_receipt',
                        poll: 'eth_getTransactionReceipt',
                        outcome_url: `/v1/wallet/send/${hash}`,
                        must_not_resubmit: true,
                      }
                    : receipt && receipt.rung !== 'submitted'
                      ? { tx_hash: hash, nonce: prior.evidence.nonce, receipt, rung: receipt.rung }
                      : terminal!),
                },
                decision: 'broadcast',
                path,
                account: sw!.row.address,
                walletId: sw!.row.id,
                attestor: null,
                txHash: hash,
                nonce: prior.evidence.nonce ?? null,
                reasonCode: null,
              };
            }
            if (ctx.sendTx!.nonce !== undefined) {
              const nonce = ctx.sendTx!.nonce;
              await lease.checkClientNonce(nonce);
              const expected = await lease.peek();
              if (nonce > expected) throw new NonceGapError(nonce, expected);
              if (nonce < expected) throw new NonceOutstandingError(nonce);
            }
            try {
              return await execute(lease);
            } finally {
              if (transactionOpen) {
                await client.query('ROLLBACK');
                transactionOpen = false;
              }
              await releaseSendSignatureReservations(ctx.subject, ctx.requestHash, client, true);
            }
          })
        : await execute();
    } catch (err) {
      if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
      const unavailable = !signingStarted && err instanceof RpcUnavailableError;
      try {
        // Only undo this request's provisional charge, never retained signing evidence.
        if (unavailable && dailyReservationId !== null) {
          await client.query(
            `delete from wallet_signatures s
             where s.id = $1 and s.wallet_id = $2 and s.tx_hash is null
               and not exists (select 1 from wallet_signature_reservations r where r.signature_id = s.id)`,
            [dailyReservationId, walletId]
          );
        }
      } finally {
        client.release(discard || err instanceof NonceLockReleaseError);
      }
      if (unavailable)
        return refuse(503, 'rpc_unavailable', {
          error: 'rpc_unavailable',
          message: 'RPC nodes unavailable. Please try again.',
        });
      if (ctx.sendTx) {
        req.log.warn({ err, route: ctx.route }, 'send refused');
        if (err instanceof NonceGapError)
          return refuse(409, 'nonce_gap', {
            expected_nonce: err.expected,
            supplied_nonce: err.nonce,
          });
        if (err instanceof NonceBelowLatestError)
          return refuse(409, 'nonce_below_latest', { expected_nonce: err.latest });
        if (err instanceof NonceOutstandingError) return refuse(409, 'nonce_outstanding', {});
        if (err instanceof NonceSigningBusyError) return refuse(409, 'send_in_progress', {});
        if (err instanceof NonceUnresolvedError) return refuse(409, 'nonce_unresolved', {});
      }
      if (err instanceof RouteRefusal) return refuse(err.status, err.code, err.body, err.headers);
      if (err instanceof CustodyAuthorityError)
        return refuse(503, err.code, { error: err.code, replication_pending: true });
      if (err instanceof NonceUnresolvedError) {
        return refuse(503, 'nonce_unresolved', nonceUnresolvedBody(err));
      }
      if (err instanceof NonceGapError) {
        return refuse(409, 'nonce_gap', {
          error: 'nonce_gap',
          expected_nonce: err.expected,
          supplied_nonce: err.nonce,
        });
      }
      if (err instanceof NonceSigningBusyError) {
        return refuse(409, 'send_in_progress', { error: 'send_in_progress' });
      }
      if (err instanceof NonceBelowLatestError) {
        return refuse(409, 'nonce_below_latest', {
          error: 'nonce_below_latest',
          nonce: err.nonce,
          latest: err.latest,
        });
      }
      if (err instanceof NonceOutstandingError) {
        return refuse(409, 'nonce_outstanding', { error: 'nonce_outstanding', nonce: err.nonce });
      }
      if (err instanceof AttestorError) {
        return refuse(
          attestorErrorStatus(err),
          `${err.category}:${err.code}`,
          attestorErrorBody(err)
        );
      }
      if (err instanceof RateLimitedError) {
        return refuse(429, `rate_limited_${err.scope}`, rateLimitBody(err));
      }
      req.log.error({ err, route: ctx.route }, 'signing failed');
      return refuse(500, 'internal', {
        error: ctx.route.endsWith('/send') ? 'send_failed' : 'sign_failed',
        detail: (err as Error).message,
      });
    }
    client.release(discard);

    if (completed.signatureLog && dailyReservationId === null) {
      await logSignature(completed.signatureLog);
    }
    await recordSigningAudit(pool, {
      requestId: ctx.requestId,
      clientSubject: ctx.subject,
      account: completed.account,
      walletId: completed.walletId,
      route: ctx.route,
      kind: ctx.kind,
      path: completed.path,
      decision: completed.decision,
      reasonCode: completed.reasonCode,
      requestHash: ctx.requestHash,
      sessionId: completed.attestor?.sessionId ?? null,
      attestorAudit: completed.attestor?.audit ?? ([] as NodeAudit[]),
      txHash: completed.txHash,
      nonce: completed.nonce,
    });
    void reply.header('x-request-id', ctx.requestId);
    return reply.code(completed.status).send(completed.body);
  }

  async function prepareTx(
    req: FastifyRequest,
    signer: WalletSigner,
    tx: TxRequest
  ): Promise<Omit<TransactionSerializableEIP1559, 'nonce'>> {
    const params = buildTxParams(tx);
    try {
      await rpc.simulate({
        from: signer.address,
        to: params.to,
        data: params.data,
        value: params.value,
      });
    } catch (err) {
      if (err instanceof RpcResponseError) {
        req.log.warn(
          {
            route: req.routeOptions.url,
            member_index: err.memberIndex,
            message: rpc.simulationLogMessage(err.message),
          },
          'simulation_failed'
        );
        const code = /insufficient funds/i.test(err.message)
          ? 'insufficient_funds'
          : 'simulation_failed';
        throw new RouteRefusal(422, code, {
          error: 'simulation_failed',
          message: SEND_REFUSAL_MESSAGES.simulation_failed,
        });
      }
      throw err;
    }
    const gas = await rpc.prepareGas({
      from: signer.address,
      to: params.to,
      data: params.data,
      value: params.value,
      gas: params.gas,
      maxFeePerGas: params.maxFeePerGas,
      maxPriorityFeePerGas: params.maxPriorityFeePerGas,
    });
    return {
      type: 'eip1559',
      chainId: tx.chainId ?? env.HYPERPAXEER_CHAIN_ID,
      to: params.to,
      value: params.value,
      data: params.data,
      gas: gas.gas,
      maxFeePerGas: gas.maxFeePerGas,
      maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
    };
  }

  const ipOf = (req: FastifyRequest): string | null => req.ip;

  app.post('/v1/wallet/sign-digest', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = SignDigestBody.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    const c = parsed.data.construction;
    return run(
      req,
      reply,
      {
        requestId: randomUUID(),
        subject: req.user!.id,
        route: '/v1/wallet/sign-digest',
        kind: 'typed_data',
        requestHash: hashRequest(parsed.data),
        attestorOnly: true,
      },
      c.kind === 'sponsored_batch'
        ? c.calls.reduce((sum, call) => sum + BigInt(call.value), 0n)
        : 0n,
      async ({ client, sw }) => {
        if (
          BigInt(c.chainId) !== BigInt(sw.row.chain_id) ||
          sw.row.chain_id !== env.HYPERPAXEER_CHAIN_ID
        )
          throw new RouteRefusal(403, 'chain_mismatch', { error: 'chain_mismatch' });
        if (c.kind === 'sponsored_batch') {
          if (
            c.account.toLowerCase() !== sw.row.address.toLowerCase() ||
            BigInt(c.quote.deadline) <= BigInt(Math.floor(Date.now() / 1000)) ||
            BigInt(c.quote.tokenAmount) > BigInt(c.quote.maxTokenAmount)
          )
            throw new RouteRefusal(403, 'consent_mismatch', { error: 'consent_mismatch' });
        } else if (
          BigInt(c.nonce) !== BigInt(await rpc.getTransactionCount(sw.row.address as Hex, 'latest'))
        )
          throw new RouteRefusal(409, 'authorization_nonce_changed', {
            error: 'authorization_nonce_changed',
          });
        if (
          c.kind === 'eip7702_authorization' &&
          !env.WALLET_AUTHORIZATION_DELEGATES.includes(c.address.toLowerCase())
        ) {
          throw new RouteRefusal(403, 'delegate_not_allowed', { error: 'delegate_not_allowed' });
        }
        const digest = constructionDigest(c);
        const signed = await signConstruction(
          sw,
          req,
          { kind: 'eth_sign_digest', digest, construction: c },
          digest,
          client
        );
        if (
          c.kind === 'sponsored_batch' &&
          BigInt(c.quote.deadline) <= BigInt(Math.floor(Date.now() / 1000))
        )
          throw new RouteRefusal(403, 'consent_expired', { error: 'consent_expired' });
        if (
          c.kind === 'eip7702_authorization' &&
          BigInt(c.nonce) !== BigInt(await rpc.getTransactionCount(sw.row.address as Hex, 'latest'))
        )
          throw new RouteRefusal(409, 'authorization_nonce_changed', {
            error: 'authorization_nonce_changed',
          });
        return {
          status: 200,
          body: { signature: signed.signature, address: sw.row.address },
          decision: 'signed',
          path: 'attestor',
          account: sw.row.address,
          walletId: sw.row.id,
          attestor: signed.result,
          txHash: null,
          nonce: null,
          reasonCode: null,
        };
      }
    );
  });

  app.post('/v1/wallet/sign', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = SignTxBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    }
    const userId = req.user!.id;
    const { tx } = parsed.data;
    const valueWei = tx.value ? BigInt(tx.value) : 0n;
    const chainId = tx.chainId ?? env.HYPERPAXEER_CHAIN_ID;
    const requestHash = hashRequest({ tx });
    return run(
      req,
      reply,
      {
        requestId: randomUUID(),
        subject: userId,
        route: '/v1/wallet/sign',
        kind: 'transaction',
        requestHash,
        to: tx.to,
      },
      valueWei,
      async ({ client, sw, signer }) => {
        const prepared = await prepareTx(req, signer, tx);
        const broadcastDeadline = new Date(Date.now() + BROADCAST_GRACE_MS).toISOString();
        const { nonce, signed } = await nonces.withSigningLock(
          client,
          sw.row.address,
          async (lease) => {
            let nonce: number;
            if (tx.nonce !== undefined) {
              await lease.reserveClientNonce(tx.nonce);
              nonce = tx.nonce;
            } else {
              nonce = await lease.next();
            }
            const signed = await signer.signTransaction({ ...prepared, nonce });
            await lease.track(nonce, keccak256(signed.value), null);
            return { nonce, signed };
          }
        );
        const signatureLog: SignatureLogInput = {
          user_id: userId,
          wallet_id: sw.row.id,
          address: sw.row.address,
          kind: 'transaction',
          to_address: tx.to ?? null,
          value_wei: valueWei,
          chain_id: chainId,
          request_hash: requestHash,
          ip: ipOf(req),
          user_agent: req.headers['user-agent'] ?? null,
        };
        return {
          status: 200,
          body: {
            signed_tx: signed.value,
            address: sw.row.address,
            chain_id: chainId,
            nonce,
            broadcast_deadline: broadcastDeadline,
          },
          decision: 'signed',
          path: signer.path,
          account: sw.row.address,
          walletId: sw.row.id,
          attestor: signed.attestor,
          txHash: null,
          nonce,
          reasonCode: null,
          signatureLog,
        };
      }
    );
  });

  app.get('/v1/wallet/send/:hash', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const hash = z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/)
      .safeParse((req.params as { hash: unknown }).hash);
    if (!hash.success) return reply.code(400).send(sendRefusalBody('send_failed'));
    const outcome = await humanSends.outcome(hash.data as Hex, req.user!.id);
    return outcome ? reply.send(outcome) : reply.code(404).send(sendRefusalBody('send_failed'));
  });

  app.post(
    '/v1/wallet/send',
    {
      preHandler: requireAuth,
    },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const parsed = SendTxBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
      }
      const headers = SendTxHeaders.safeParse(req.headers);
      if (!headers.success)
        return reply.code(400).send({ error: 'invalid_body', issues: headers.error.issues });
      const userId = req.user!.id;
      const { tx } = parsed.data;
      const valueWei = tx.value ? BigInt(tx.value) : 0n;
      const chainId = tx.chainId ?? env.HYPERPAXEER_CHAIN_ID;
      const requestHash = sendRequestHash(headers.data['idempotency-key']);
      const requestId = randomUUID();
      return run(
        req,
        reply,
        {
          sendTx: tx,
          requestId,
          subject: userId,
          route: '/v1/wallet/send',
          kind: 'transaction',
          requestHash,
          to: tx.to,
        },
        valueWei,
        async ({ client, sw, signer, lease }) => {
          if (!lease) throw new Error('send requires a nonce lease');
          const prepared = await prepareTx(req, signer, tx);
          const outcome = await (async () => {
            if (tx.nonce !== undefined) await lease.reserveClientNonce(tx.nonce);
            const nonce = tx.nonce ?? (await lease.next());
            const signed = await signer.signTransaction({ ...prepared, nonce });
            const sent = await broadcastReserved(lease, nonce, signed.value, async (raw) => {
              try {
                return await rpc.sendRawTransactionVia(raw);
              } catch (error) {
                if (error instanceof TransactionRejectedError) {
                  const journal = await client.query<{ approval_id: string }>(
                    `select signature_id::text as approval_id from wallet_signature_reservations
                     where wallet_id=$1 and kind='transaction' and tx_hash=$2`,
                    [sw.row.id, keccak256(raw)]
                  );
                  if (journal.rows[0])
                    await humanSends.rejected(journal.rows[0].approval_id, client);
                }
                throw error;
              }
            });
            return sent.hash !== null
              ? { ok: true as const, hash: sent.hash, nonce, signed, receipt: sent.receipt }
              : { ok: false as const, error: sent.error as Error, nonce, signed };
          })();
          const signatureLogFor = (txHash: string): SignatureLogInput => ({
            user_id: userId,
            wallet_id: sw.row.id,
            address: sw.row.address,
            kind: 'transaction',
            to_address: tx.to ?? null,
            value_wei: valueWei,
            chain_id: chainId,
            request_hash: requestHash,
            tx_hash: txHash,
            ip: ipOf(req),
            user_agent: req.headers['user-agent'] ?? null,
          });
          if (!outcome.ok && outcome.error instanceof TransactionHeldError) {
            return {
              status: 202,
              body: transactionHeldBody(outcome.error),
              decision: 'broadcast',
              path: signer.path,
              account: sw.row.address,
              walletId: sw.row.id,
              attestor: outcome.signed.attestor,
              txHash: outcome.error.hash,
              nonce: outcome.nonce,
              reasonCode: null,
              signatureLog: signatureLogFor(outcome.error.hash),
            };
          }
          if (!outcome.ok && outcome.error instanceof NonceConflictError) {
            req.log.warn({ err: outcome.error, userId }, 'send nonce conflict');
            return {
              status: 409,
              body: sendRefusalBody('nonce_conflict'),
              decision: 'broadcast_failed',
              path: signer.path,
              account: sw.row.address,
              walletId: sw.row.id,
              attestor: outcome.signed.attestor,
              txHash: null,
              nonce: outcome.nonce,
              reasonCode: 'nonce_conflict',
            };
          }
          if (
            !outcome.ok &&
            outcome.error instanceof BroadcastOutcomeUnknownError &&
            outcome.error.receiptUnavailable
          ) {
            const signatureLog = signatureLogFor(outcome.error.hash);
            return {
              status: 202,
              body: {
                tx_hash: outcome.error.hash,
                address: sw.row.address,
                chain_id: chainId,
                error: 'sequencer_receipt_unavailable',
                rung: 'submitted',
                retry: 'poll_receipt',
                poll: 'eth_getTransactionReceipt',
                must_not_resubmit: true,
              },
              decision: 'broadcast',
              path: signer.path,
              account: sw.row.address,
              walletId: sw.row.id,
              attestor: outcome.signed.attestor,
              txHash: outcome.error.hash,
              nonce: outcome.nonce,
              reasonCode: 'sequencer_receipt_unavailable',
              signatureLog,
            };
          }
          if (!outcome.ok && outcome.error instanceof BroadcastOutcomeUnknownError) {
            return {
              status: 202,
              body: outcomeUnknownBody(outcome.error),
              decision: 'broadcast_failed',
              path: signer.path,
              account: sw.row.address,
              walletId: sw.row.id,
              attestor: outcome.signed.attestor,
              txHash: outcome.error.hash,
              nonce: outcome.nonce,
              reasonCode: 'broadcast_outcome_unknown',
              signatureLog: signatureLogFor(outcome.error.hash),
            };
          }
          if (!outcome.ok) {
            req.log.error({ err: outcome.error, userId }, 'send_transaction broadcast failed');
            return {
              status: outcome.error instanceof TransactionRejectedError ? 422 : 202,
              body:
                outcome.error instanceof TransactionRejectedError
                  ? sendRefusalBody(
                      /insufficient funds/i.test(outcome.error.message)
                        ? 'insufficient_funds'
                        : 'send_failed',
                      {
                        legacy_code: 'send_rejected',
                        ...(!/insufficient funds/i.test(outcome.error.message)
                          ? { request_id: requestId }
                          : {}),
                      }
                    )
                  : {
                      error: 'outcome_unknown',
                      tx_hash: keccak256(outcome.signed.value),
                      nonce: outcome.nonce,
                      retry: 'poll_receipt',
                      poll: 'eth_getTransactionReceipt',
                      outcome_url: `/v1/wallet/send/${keccak256(outcome.signed.value)}`,
                      must_not_resubmit: true,
                    },
              decision: 'broadcast_failed',
              path: signer.path,
              account: sw.row.address,
              walletId: sw.row.id,
              attestor: outcome.signed.attestor,
              txHash: null,
              nonce: outcome.nonce,
              reasonCode:
                outcome.error instanceof RpcResponseError
                  ? `rpc_${outcome.error.code}`
                  : 'rpc_unavailable',
            };
          }
          const signatureLog = signatureLogFor(outcome.hash);
          const receipt = await sequencerReceipt(outcome.hash, outcome.receipt);
          return {
            status: receipt.status,
            body: {
              tx_hash: outcome.hash,
              address: sw.row.address,
              chain_id: chainId,
              ...receipt.body,
            },
            decision: 'broadcast',
            path: signer.path,
            account: sw.row.address,
            walletId: sw.row.id,
            attestor: outcome.signed.attestor,
            txHash: outcome.hash,
            nonce: outcome.nonce,
            reasonCode: null,
            signatureLog,
          };
        }
      );
    }
  );

  app.post('/v1/wallet/sign-message', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = SignMessageBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    }
    const userId = req.user!.id;
    const requestHash = hashRequest({ message: parsed.data.message });
    return run(
      req,
      reply,
      {
        requestId: randomUUID(),
        subject: userId,
        route: '/v1/wallet/sign-message',
        kind: 'message',
        requestHash,
      },
      0n,
      async ({ sw, signer }) => {
        const signed = await signer.signMessage(parsed.data.message);
        const signatureLog: SignatureLogInput = {
          user_id: userId,
          wallet_id: sw.row.id,
          address: sw.row.address,
          kind: 'message',
          request_hash: requestHash,
          ip: ipOf(req),
          user_agent: req.headers['user-agent'] ?? null,
        };
        return {
          status: 200,
          body: { signature: signed.value, address: sw.row.address },
          decision: 'signed',
          path: signer.path,
          account: sw.row.address,
          walletId: sw.row.id,
          attestor: signed.attestor,
          txHash: null,
          nonce: null,
          reasonCode: null,
          signatureLog,
        };
      }
    );
  });

  app.post('/v1/wallet/sign-typed-data', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = SignTypedDataBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_body', issues: parsed.error.issues });
    }
    const userId = req.user!.id;
    const document = 'typedData' in parsed.data ? parsed.data.typedData : parsed.data.typed_data;
    const td = document as unknown as TypedDataDefinition;
    const requestHash = hashRequest({ typed_data: document });
    return run(
      req,
      reply,
      {
        requestId: randomUUID(),
        subject: userId,
        route: '/v1/wallet/sign-typed-data',
        kind: 'typed_data',
        requestHash,
      },
      0n,
      async ({ sw, signer }) => {
        const signed = await signer.signTypedData(td);
        const signatureLog: SignatureLogInput = {
          user_id: userId,
          wallet_id: sw.row.id,
          address: sw.row.address,
          kind: 'typed_data',
          request_hash: requestHash,
          ip: ipOf(req),
          user_agent: req.headers['user-agent'] ?? null,
        };
        return {
          status: 200,
          body: { signature: signed.value, address: sw.row.address },
          decision: 'signed',
          path: signer.path,
          account: sw.row.address,
          walletId: sw.row.id,
          attestor: signed.attestor,
          txHash: null,
          nonce: null,
          reasonCode: null,
          signatureLog,
        };
      }
    );
  });
}

function buildTxParams(tx: TxRequest): {
  to?: `0x${string}`;
  value?: bigint;
  data?: `0x${string}`;
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce?: number;
} {
  const out: ReturnType<typeof buildTxParams> = {};
  if (tx.to) out.to = tx.to as `0x${string}`;
  if (tx.value !== undefined) out.value = BigInt(tx.value);
  if (tx.data) out.data = tx.data as `0x${string}`;
  if (tx.gas !== undefined) out.gas = BigInt(tx.gas);
  if (tx.maxFeePerGas !== undefined) out.maxFeePerGas = BigInt(tx.maxFeePerGas);
  if (tx.maxPriorityFeePerGas !== undefined)
    out.maxPriorityFeePerGas = BigInt(tx.maxPriorityFeePerGas);
  if (tx.nonce !== undefined) out.nonce = tx.nonce;
  return out;
}

const CanonicalUint = z
  .string()
  .max(78)
  .regex(/^(0|[1-9][0-9]*)$/)
  .refine((v) => BigInt(v) < 1n << 256n);
const CanonicalU64 = CanonicalUint.refine((v) => BigInt(v) < (1n << 64n) - 1n);
const WireAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const WireBytes = z
  .string()
  .max(65_538)
  .regex(/^0x(?:[0-9a-fA-F]{2})*$/);
export const SponsoredConstruction = z
  .object({
    kind: z.literal('sponsored_batch'),
    chainId: CanonicalUint,
    account: WireAddress,
    nonce: CanonicalUint,
    calls: z
      .array(z.object({ to: WireAddress, value: CanonicalUint, data: WireBytes }).strict())
      .min(1)
      .max(128),
    quote: z
      .object({
        sponsor: WireAddress,
        token: WireAddress,
        maxTokenAmount: CanonicalUint,
        tokenAmount: CanonicalUint,
        deadline: CanonicalU64,
        quoteNonce: CanonicalUint,
        gasCost: CanonicalUint,
      })
      .strict(),
  })
  .strict();
export const DigestConstructionBody = z.discriminatedUnion('kind', [
  SponsoredConstruction,
  z
    .object({
      kind: z.literal('eip7702_authorization'),
      chainId: CanonicalUint,
      address: WireAddress,
      nonce: CanonicalU64,
    })
    .strict(),
]);
export const SignDigestBody = z.object({ construction: DigestConstructionBody }).strict();

interface OriginalLxWallet {
  id: string;
  address: string;
  chain_id: number;
  did: string;
  main_account_id: string;
  layerx_key_id: string;
  is_disabled: boolean;
  archived_at: unknown;
  binding_state: string;
}
interface LxArtifact {
  kind: 'lx_send_authorization';
  id: string;
  activity: string;
  signing_preimage: string;
  public_key: string;
  key_id: string;
  principal: string;
  did: string;
  account_id: string;
  epoch: number;
  participants: string[];
  network_id: number;
  protocol_version: number;
  session_id: string;
  disclosure: ActivityDisclosureWire;
  expires_at: string;
}
interface LxApprovalRow {
  id: string;
  wallet_id: string;
  principal: string;
  state: 'reviewed' | 'approved' | 'signing_unknown' | 'signed';
  artifact: LxArtifact;
  approval: ActivityApprovalWire | null;
  evidence: { signature: string; attestor_audit: NodeAudit[] } | null;
}
function stableLx(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableLx).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => JSON.stringify(key) + ':' + stableLx(item))
        .join(',') +
      '}'
    );
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error('non-JSON LX artifact');
  return encoded;
}
export async function lxApprovalRoutes(
  app: FastifyInstance,
  pool: Pool,
  attestors: AttestorClient | null,
  limiter: RateLimiter
): Promise<void> {
  const recovery = new ApprovalRecovery(pool);
  await recovery.initialize();
  const idSchema = z.string().uuid();
  const bareBytes = z
    .string()
    .max(2_097_152)
    .regex(/^(?:[0-9a-f]{2})+$/);
  const reviewSchema = z
    .object({
      activity: bareBytes,
      kind: z.literal('lx_send_authorization').default('lx_send_authorization'),
    })
    .strict();
  const approveSchema = z
    .object({
      review_id: idSchema,
      activity: bareBytes,
      signing_preimage: z.string().regex(/^[0-9a-f]{64}$/),
      disclosure: z.unknown(),
      expires_at: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
      decision: z.literal('approve'),
    })
    .strict();
  const signSchema = z.object({ approval_id: idSchema }).strict();
  const response = (row: LxApprovalRow) => ({
    ...row.artifact,
    state: row.state,
    ...(row.approval ? { approval: row.approval } : {}),
    ...(row.evidence ?? {}),
  });
  const refusal = (status: number, code: string): never => {
    throw new RouteRefusal(status, code, { error: code });
  };
  async function original(client: PoolClient, subject: string): Promise<OriginalLxWallet> {
    const found = await client.query<OriginalLxWallet>(
      `select id,address,chain_id,did,main_account_id,layerx_key_id,is_disabled,archived_at,binding_state
      from wallets where user_id=$1 and kind='standard' for update`,
      [subject]
    );
    const wallet = found.rows[0];
    if (
      !wallet ||
      wallet.is_disabled ||
      wallet.archived_at !== null ||
      wallet.binding_state !== 'bound' ||
      !wallet.layerx_key_id ||
      !wallet.did ||
      !wallet.main_account_id
    )
      return refusal(403, 'original_lx_identity_unavailable');
    const key = requireInventoryKey(wallet.layerx_key_id, 'sign', subject);
    if (
      key.curve !== 'ed25519' ||
      didFromPublicKey(key.public_key) !== wallet.did ||
      mainAccountId(wallet.did) !== wallet.main_account_id
    )
      return refusal(403, 'original_lx_identity_mismatch');
    return wallet;
  }
  async function retained(
    client: PoolClient,
    subject: string,
    id: string,
    wallet: OriginalLxWallet
  ): Promise<LxApprovalRow> {
    const found = await client.query<LxApprovalRow>(
      'select * from wallet_lx_approvals where id=$1 and principal=$2 for update',
      [id, subject]
    );
    const row = found.rows[0];
    if (!row || row.wallet_id !== wallet.id) return refusal(404, 'lx_approval_not_found');
    const a = row.artifact;
    const key = requireInventoryKey(wallet.layerx_key_id, 'sign', subject);
    if (
      a.id !== row.id ||
      a.principal !== subject ||
      a.key_id !== wallet.layerx_key_id ||
      a.did !== wallet.did ||
      a.account_id !== wallet.main_account_id ||
      a.public_key !== key.public_key ||
      a.epoch !== key.epoch ||
      a.network_id !== wallet.chain_id
    )
      return refusal(409, 'lx_approval_identity_changed');
    return row;
  }
  async function transaction<T>(
    work: (client: PoolClient) => Promise<T>,
    connection?: PoolClient,
    before?: (client: PoolClient) => Promise<void>
  ): Promise<T> {
    const client = connection ?? (await pool.connect());
    let begun = false;
    try {
      if (before) await before(client);
      await client.query('begin');
      begun = true;
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      if (begun) await client.query('rollback').catch(() => undefined);
      throw error;
    } finally {
      if (!connection) client.release();
    }
  }
  async function guarded(reply: FastifyReply, work: () => Promise<unknown>): Promise<FastifyReply> {
    try {
      return reply.send(await work());
    } catch (error) {
      if (error instanceof ApprovalRefused)
        return reply.code(error.status).send({ ...error.body, state: 'refused' });
      if (error instanceof RouteRefusal) return reply.code(error.status).send(error.body);
      if (error instanceof AttestorError)
        return reply.code(attestorErrorStatus(error)).send(attestorErrorBody(error));
      if (error instanceof CustodyAuthorityError)
        return reply.code(503).send({ error: error.code });
      if (error instanceof RateLimitedError) return reply.code(429).send(rateLimitBody(error));
      return reply.code(503).send({ error: 'lx_producer_unavailable' });
    }
  }
  app.post(
    '/v1/wallet/lx/review',
    { preHandler: requireAuth, bodyLimit: 2_400_000 },
    async (req, reply) => {
      const parsed = reviewSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_lx_review' });
      return guarded(reply, async () => {
        await limiter.consume('client', req.user!.id);
        if (!attestors) return refusal(503, 'attestor_custody_required');
        const activity = parsed.data.activity;
        const kind = parsed.data.kind;
        const raw = Buffer.from(activity, 'hex');
        if (raw.length < 5 || raw.readUInt16BE(0) < 1 || raw.readUInt16BE(0) > 3)
          return refusal(409, 'lx_protocol_unsupported');
        if (raw.readUInt16BE(2) !== 0x1001 || raw[4] !== 11)
          return refusal(400, 'lx_unsigned_canonical_required');
        return transaction(
          async (client) => {
            const wallet = await original(client, req.user!.id);
            await client.query(
              "delete from wallet_lx_approvals where principal=$1 and state in ('reviewed','approved') and expires_at<=now()",
              [req.user!.id]
            );
            const count = await client.query<{ count: string }>(
              `select count(*)::text as count from wallet_lx_approvals where principal=$1 and state in ('reviewed','approved','signing_unknown')
           and not exists (select 1 from wallet_approval_recovery r where r.domain='lx'
             and r.approval_id=wallet_lx_approvals.id::text and r.phase='refused')`,
              [req.user!.id]
            );
            if (!count.rows[0] || BigInt(count.rows[0].count) >= 256n)
              return refusal(429, 'lx_approval_capacity');
            const id = randomUUID();
            const session = randomUUID();
            const review = await attestors.reviewLxActivity({
              keyId: wallet.layerx_key_id,
              sessionId: session,
              activity,
              kind,
              owner: req.user!.id,
              token: bearerToken(req),
            });
            const digest = lxSigningPreimage(activity, kind);
            if (
              review.signing_preimage !== digest ||
              review.network_id !== wallet.chain_id ||
              review.network_id !== env.HYPERPAXEER_CHAIN_ID ||
              review.disclosure.account !== wallet.main_account_id
            )
              return refusal(403, 'lx_review_binding_mismatch');
            const now = BigInt(Math.floor(Date.now() / 1000));
            const until = BigInt(review.not_after);
            const expiry = until < now + 600n ? until : now + 600n;
            if (expiry <= now || BigInt(review.disclosure.not_before) > now)
              return refusal(403, 'lx_activity_outside_validity');
            const artifact: LxArtifact = {
              id,
              kind,
              activity,
              signing_preimage: digest,
              public_key: review.public_key,
              key_id: wallet.layerx_key_id,
              principal: req.user!.id,
              did: wallet.did,
              account_id: wallet.main_account_id,
              epoch: review.epoch,
              participants: review.participants,
              network_id: review.network_id,
              protocol_version: review.protocol_version,
              session_id: session,
              disclosure: review.disclosure,
              expires_at: expiry.toString(),
            };
            await client.query(
              `insert into wallet_lx_approvals(id,wallet_id,principal,session_id,state,artifact,expires_at,review_evidence) values($1,$2,$3,$4,'reviewed',$5::jsonb,to_timestamp($6::double precision),$7::jsonb)`,
              [
                id,
                wallet.id,
                req.user!.id,
                session,
                JSON.stringify(artifact),
                artifact.expires_at,
                JSON.stringify(review.audit),
              ]
            );
            return { ...artifact, state: 'reviewed' };
          },
          undefined,
          async (client) => {
            const wallet = await original(client, req.user!.id);
            await limiter.consume('account', wallet.address, client);
          }
        );
      });
    }
  );
  app.post(
    '/v1/wallet/lx/approve',
    { preHandler: requireAuth, bodyLimit: 2_400_000 },
    async (req, reply) => {
      const parsed = approveSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'explicit_lx_approval_required' });
      return guarded(reply, async () => {
        await limiter.consume('client', req.user!.id);
        return transaction(async (client) => {
          const wallet = await original(client, req.user!.id);
          const row = await retained(client, req.user!.id, parsed.data.review_id, wallet);
          const a = row.artifact;
          if (
            parsed.data.activity !== a.activity ||
            parsed.data.signing_preimage !== a.signing_preimage ||
            parsed.data.expires_at !== a.expires_at ||
            stableLx(parsed.data.disclosure) !== stableLx(a.disclosure)
          )
            return refusal(409, 'lx_review_changed');
          if (row.state !== 'reviewed') return response(row);
          if (BigInt(a.expires_at) <= BigInt(Math.floor(Date.now() / 1000)))
            return refusal(403, 'lx_approval_expired');
          const approval: ActivityApprovalWire = {
            version: 1,
            principal: a.principal,
            key_id: a.key_id,
            network_id: a.network_id,
            protocol_version: a.protocol_version,
            session_id: a.session_id,
            activity_digest: a.signing_preimage,
            expires_at: a.expires_at,
          };
          await client.query(
            "update wallet_lx_approvals set state='approved',approval=$2::jsonb,approved_at=now() where id=$1",
            [row.id, JSON.stringify(approval)]
          );
          return response({ ...row, state: 'approved', approval });
        });
      });
    }
  );
  async function reconcile(id: string, subject: string, token?: string): Promise<LxApprovalRow> {
    return recovery.locked('lx', id, async (client) => {
      const row = await transaction(
        async (client) => retained(client, subject, id, await original(client, subject)),
        client
      );
      if (row.state !== 'signing_unknown') return row;
      const a = row.artifact;
      const binding = approvalBinding(a, row.approval);
      const prior = await recovery.read('lx', id, client);
      if (!token && !prior?.evidence.result) return row;
      const progress = await retainedSignature(
        recovery,
        'lx',
        id,
        binding,
        async () => {
          if (!attestors || !token) return refusal(503, 'attestor_custody_required');
          return signApprovalSession(attestors, {
            sessionId: a.session_id,
            keyId: a.key_id,
            participants: a.participants,
            payload: {
              kind: a.kind,
              activity: `0x${a.activity}`,
              disclosure: a.disclosure,
              approval: row.approval!,
            },
            token,
          });
        },
        async (signed) => {
          const signature = signed.signature.slice(2);
          if (
            signed.sessionId !== a.session_id ||
            signed.signedBytes !== `0x${a.signing_preimage}` ||
            signed.kind !== a.kind ||
            signed.recoveryId !== null ||
            stableLx(signed.participants) !== stableLx(a.participants) ||
            !verifyLxSignature(a.public_key, Buffer.from(a.signing_preimage, 'hex'), signature)
          ) {
            return refusal(502, 'lx_signature_evidence_mismatch');
          }
          return undefined;
        },
        client
      );
      const result = progress.evidence.result;
      if (!result) return refusal(502, 'lx_signature_evidence_mismatch');
      const evidence = { signature: result.signature.slice(2), attestor_audit: result.audit };
      return transaction(async (client) => {
        const current = await retained(client, subject, id, await original(client, subject));
        if (approvalBinding(current.artifact, current.approval) !== binding)
          return refusal(409, 'lx_signing_state_changed');
        await client.query(
          "update wallet_lx_approvals set state='signed',evidence=$2::jsonb,completed_at=now() where id=$1",
          [id, JSON.stringify(evidence)]
        );
        return { ...current, state: 'signed' as const, evidence };
      }, client);
    });
  }
  app.get('/v1/wallet/lx/approvals/:id', { preHandler: requireAuth }, async (req, reply) => {
    const id = idSchema.safeParse((req.params as { id: unknown }).id);
    if (!id.success) return reply.code(400).send({ error: 'invalid_lx_approval_id' });
    return guarded(reply, async () => {
      try {
        return response(await reconcile(id.data, req.user!.id, bearerToken(req)));
      } catch (error) {
        if (error instanceof ApprovalRefused || error instanceof RouteRefusal) throw error;
        reply.code(202);
        return response(
          await transaction(async (client) =>
            retained(client, req.user!.id, id.data, await original(client, req.user!.id))
          )
        );
      }
    });
  });
  app.post('/v1/wallet/lx/sign', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = signSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'retained_lx_approval_required' });
    return guarded(reply, async () => {
      await limiter.consume('client', req.user!.id);
      if (!attestors) return refusal(503, 'attestor_custody_required');
      const staged = await transaction(async (client) => {
        const wallet = await original(client, req.user!.id);
        const row = await retained(client, req.user!.id, parsed.data.approval_id, wallet);
        if (row.state === 'signed' || row.state === 'signing_unknown') return row;
        if (row.state !== 'approved' || !row.approval)
          return refusal(403, 'explicit_lx_approval_required');
        if (BigInt(row.artifact.expires_at) <= BigInt(Math.floor(Date.now() / 1000)))
          return refusal(403, 'lx_approval_expired');
        await client.query(
          "update wallet_lx_approvals set state='signing_unknown',attempted_at=now() where id=$1",
          [row.id]
        );
        return { ...row, state: 'signing_unknown' as const };
      });
      try {
        return response(await reconcile(staged.id, req.user!.id, bearerToken(req)));
      } catch (error) {
        if (error instanceof ApprovalRefused || error instanceof RouteRefusal) throw error;
        reply.code(202);
        return response(staged);
      }
    });
  });
  app.addHook('onReady', async () => {
    const pending = await pool.query<{ id: string; principal: string }>(
      `select a.id,a.principal from wallet_lx_approvals a join wallet_approval_recovery r
       on r.domain='lx' and r.approval_id=a.id::text where r.phase='signed' and a.state='signing_unknown'`
    );
    for (const row of pending.rows)
      await reconcile(row.id, row.principal).catch((error) =>
        app.log.warn({ err: error }, 'LX evidence recovery deferred')
      );
  });
}
