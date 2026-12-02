import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { keccak256, parseTransaction, recoverTransactionAddress, type Hex } from 'viem';
import { TransactionHeldError, TransactionRejectedError, type RpcPool } from '../rpc/pool.js';
import { ApprovalRecovery, type RecoveryEntry } from './approvalRecovery.js';

export class HumanSendRecovery {
  private readonly store: ApprovalRecovery;
  constructor(
    private readonly app: FastifyInstance,
    pool: ApprovalRecovery['pool'],
    private readonly rpc: RpcPool
  ) {
    this.store = new ApprovalRecovery(pool);
  }
  async retain(signatureId: string, raw: Hex, connection?: PoolClient): Promise<void> {
    const hash = keccak256(raw);
    const nonce = parseTransaction(raw).nonce;
    const address = (
      await recoverTransactionAddress({
        serializedTransaction: raw as Parameters<
          typeof recoverTransactionAddress
        >[0]['serializedTransaction'],
      })
    ).toLowerCase() as Hex;
    if (nonce === undefined) throw new Error('human send nonce is missing');
    await this.store.save(
      {
        domain: 'human',
        approval_id: signatureId,
        binding: hash,
        phase: 'signed',
        evidence: { raw, tx_hash: hash, signature_id: signatureId, nonce, address },
      },
      connection
    );
    const saved = await (connection ?? this.store.pool).query(
      'update wallet_signatures set tx_hash=$2 where id=$1',
      [signatureId, hash]
    );
    if (saved.rowCount !== 1) throw new Error('human send reservation vanished before submission');
  }
  async rejected(signatureId: string, connection?: PoolClient): Promise<void> {
    const entry = await this.store.read('human', signatureId, connection);
    if (entry) await this.finish(entry, 'rejected', connection);
  }
  async findRequest(
    subject: string,
    requestHash: string,
    connection: PoolClient
  ): Promise<RecoveryEntry | null> {
    const found = await connection.query<RecoveryEntry>(
      `select r.* from wallet_approval_recovery r join wallet_signatures s on s.id::text=r.approval_id
       where r.domain='human' and s.user_id=$1 and s.request_hash=$2
       order by s.id desc limit 1`,
      [subject, requestHash]
    );
    return found.rows[0] ?? null;
  }
  async outcome(hash: Hex, subject: string): Promise<Record<string, unknown> | null> {
    const found = await this.store.pool.query<RecoveryEntry>(
      `select r.* from wallet_approval_recovery r join wallet_signatures s on s.id::text=r.approval_id
       where r.domain='human' and r.binding=$1 and s.user_id=$2`,
      [hash.toLowerCase(), subject]
    );
    const entry = found.rows[0];
    if (!entry) return null;
    const state =
      entry.phase === 'absent' || entry.phase === 'rejected'
        ? 'not_found_final'
        : entry.phase === 'replaced'
          ? 'replaced'
          : entry.phase === 'settled'
            ? 'mined'
            : 'pending';
    return {
      status: state,
      tx_hash: entry.evidence.tx_hash,
      nonce: entry.evidence.nonce,
      nonce_free: state === 'not_found_final',
      ...(entry.evidence.replacement_hash
        ? { replacement_tx_hash: entry.evidence.replacement_hash }
        : {}),
    };
  }
  private async finish(
    entry: RecoveryEntry,
    phase: 'settled' | 'absent' | 'replaced' | 'rejected',
    connection?: PoolClient,
    replacement?: Hex
  ): Promise<void> {
    const { raw, ...evidence } = entry.evidence;
    const nonce = evidence.nonce ?? (raw ? parseTransaction(raw).nonce : undefined);
    const address =
      evidence.address ??
      (raw
        ? ((
            await recoverTransactionAddress({
              serializedTransaction: raw as Parameters<
                typeof recoverTransactionAddress
              >[0]['serializedTransaction'],
            })
          ).toLowerCase() as Hex)
        : undefined);
    await this.store.save(
      {
        ...entry,
        phase,
        evidence: {
          ...evidence,
          nonce,
          address,
          ...(replacement ? { replacement_hash: replacement } : {}),
        },
      },
      connection
    );
    if (phase !== 'settled') {
      await (connection ?? this.store.pool).query(
        'delete from nonce_outstanding where address=$1 and nonce=$2 and tx_hash=$3',
        [address, nonce, evidence.tx_hash]
      );
    }
  }
  async reconcile(): Promise<void> {
    const pending = await this.store.pool.query<RecoveryEntry>(
      "select * from wallet_approval_recovery where domain='human' and phase='signed'"
    );
    pending.rows.sort(
      (a, b) =>
        (a.evidence.nonce ?? parseTransaction(a.evidence.raw!).nonce!) -
        (b.evidence.nonce ?? parseTransaction(b.evidence.raw!).nonce!)
    );
    for (const entry of pending.rows) {
      await this.store
        .locked('human', entry.approval_id, async (client) => {
          const current = await this.store.read('human', entry.approval_id, client);
          if (!current || current.phase !== 'signed') return;
          const { raw, tx_hash: hash } = current.evidence;
          if (!raw || !hash || keccak256(raw) !== hash)
            throw new Error('human send recovery evidence mismatch');
          const address = (
            await recoverTransactionAddress({
              serializedTransaction: raw as Parameters<
                typeof recoverTransactionAddress
              >[0]['serializedTransaction'],
            })
          ).toLowerCase() as Hex;
          const nonce = parseTransaction(raw).nonce!;
          const lock = `wallet-nonce:${address}`;
          await client.query('select pg_advisory_lock(hashtextextended($1,0))', [lock]);
          try {
            const receipt = await this.rpc.sequencerReceipt(hash);
            if (receipt?.rung === 'committed') {
              await this.finish(current, 'settled', client);
              return;
            }
            const mined = await this.rpc.minedTransactionAtNonce(address, nonce);
            if (mined !== null) {
              await this.finish(
                current,
                mined.toLowerCase() === hash.toLowerCase() ? 'settled' : 'replaced',
                client,
                mined
              );
              return;
            }
            try {
              const sent = await this.rpc.sendRawTransactionVia(raw);
              if (sent.hash !== hash) throw new Error('human send recovery hash mismatch');
            } catch (error) {
              if (error instanceof TransactionHeldError) return;
              if (!(error instanceof TransactionRejectedError)) throw error;
              const [members, sequencer] = await Promise.all([
                this.rpc.lookupTransaction(hash, null),
                this.rpc.lookupSequencerTransaction(hash),
              ]);
              if (
                members.known ||
                sequencer.known ||
                members.unreachable.length ||
                sequencer.unreachable.length
              )
                return;
              const replacement = await this.rpc.minedTransactionAtNonce(address, nonce);
              if (replacement !== null)
                await this.finish(
                  current,
                  replacement.toLowerCase() === hash.toLowerCase() ? 'settled' : 'replaced',
                  client,
                  replacement
                );
              else await this.finish(current, 'absent', client);
            }
          } finally {
            await client.query('select pg_advisory_unlock(hashtextextended($1,0))', [lock]);
          }
        })
        .catch((error) =>
          this.app.log.warn(
            { err: error, signature: entry.approval_id },
            'human send reconciliation deferred'
          )
        );
    }
  }
  async start(): Promise<void> {
    await this.store.initialize();
    let running: Promise<void> | null = null;
    const resume = (): Promise<void> => {
      if (running) return running;
      running = this.reconcile()
        .catch((error) => this.app.log.warn({ err: error }, 'human send recovery unavailable'))
        .finally(() => {
          running = null;
        });
      return running;
    };
    this.app.addHook('onReady', async () => {
      await resume();
    });
    const timer = setInterval(() => {
      void resume();
    }, 5_000);
    timer.unref();
    this.app.addHook('onClose', async () => {
      clearInterval(timer);
      await running;
    });
  }
}
