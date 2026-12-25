import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { keccak256, parseTransaction, recoverTransactionAddress, type Hex } from 'viem';
import { env } from '../env.js';
import { RpcTimeoutError, RpcResponseError, type RpcPool } from '../rpc/pool.js';
import { ApprovalRecovery, recoveryLock, type RecoveryEntry } from './approvalRecovery.js';

export class HumanSendRecovery {
  private readonly store: ApprovalRecovery;
  constructor(
    private readonly app: FastifyInstance,
    pool: ApprovalRecovery['pool'],
    private readonly rpc: RpcPool
  ) {
    this.store = new ApprovalRecovery(pool);
  }
  /**
   * Keeps recovery, in this process or another, away from a send whose own request still runs: a second
   * copy taken beside it would turn the answer the person reads into a refusal of a payment that went out.
   */
  async hold(signatureId: string, connection: PoolClient): Promise<void> {
    await connection.query('select pg_advisory_lock(hashtextextended($1,0))', [
      recoveryLock('human', signatureId),
    ]);
  }
  /** Ends hold(). False when the connection may still carry the lock and must not return to the pool. */
  async finished(signatureId: string, connection: PoolClient): Promise<boolean> {
    try {
      await connection.query('select pg_advisory_unlock(hashtextextended($1,0))', [
        recoveryLock('human', signatureId),
      ]);
      return true;
    } catch (error) {
      this.app.log.warn({ err: error, signature: signatureId }, 'human send lock not released');
      return false;
    }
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
    const prior = await this.store.read('human', signatureId, connection);
    if (prior && prior.phase !== 'signed') throw new Error('human send already ended');
    await this.store.save(
      {
        domain: 'human',
        approval_id: signatureId,
        binding: hash,
        phase: 'signed',
        evidence: { tx_hash: hash, signature_id: signatureId, nonce, address },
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
    if (entry?.phase === 'signed') await this.finish(entry, 'rejected', connection);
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
    };
  }
  private async finish(
    entry: RecoveryEntry,
    phase: 'settled' | 'absent' | 'replaced' | 'rejected',
    connection?: PoolClient
  ): Promise<void> {
    await this.store.save({ ...entry, phase }, connection);
    await (connection ?? this.store.pool).query(
      `delete from nonce_outstanding where tx_hash=$3
       and ($1::text is null or address=$1) and ($2::bigint is null or nonce=$2)`,
      [entry.evidence.address, entry.evidence.nonce, entry.evidence.tx_hash]
    );
  }
  private async warn(
    entry: RecoveryEntry,
    message: string,
    connection?: PoolClient
  ): Promise<void> {
    const marked = await (connection ?? this.store.pool).query(
      `update wallet_approval_recovery set last_warning_at=now()
       where domain='human' and approval_id=$1
         and (last_warning_at is null or last_warning_at <= now()-interval '10 minutes')
       returning approval_id`,
      [entry.approval_id]
    );
    if (marked.rowCount) this.app.log.warn({ signature: entry.approval_id }, message);
  }
  private async end(
    entry: RecoveryEntry,
    phase: 'settled' | 'absent' | 'replaced',
    client: PoolClient
  ): Promise<void> {
    const lock = `wallet-nonce:${entry.evidence.address}`;
    await client.query('select pg_advisory_lock(hashtextextended($1,0))', [lock]);
    try {
      await client.query('BEGIN');
      const current = await this.store.read('human', entry.approval_id, client);
      if (current?.phase === 'signed') await this.finish(entry, phase, client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      await client.query('select pg_advisory_unlock(hashtextextended($1,0))', [lock]);
    }
  }
  private expired(entry: RecoveryEntry): boolean {
    if (!entry.signed_at) throw new Error('human send signing time is missing');
    return (
      Date.now() - new Date(entry.signed_at).getTime() >= env.SEND_RESEND_WINDOW_SECONDS * 1000
    );
  }
  async reconcile(): Promise<void> {
    const pending = await this.store.pool.query<RecoveryEntry>(
      `select * from wallet_approval_recovery where domain='human' and phase='signed'
       order by signed_at, approval_id limit $1`,
      [env.SEND_RECONCILE_MAX_ROWS]
    );
    if (pending.rows.length === env.SEND_RECONCILE_MAX_ROWS)
      this.app.log.warn(
        { rows: pending.rows.length },
        'human send reconciliation row limit reached'
      );
    const accounts = new Map<string, RecoveryEntry[]>();
    for (const entry of pending.rows) {
      const key = entry.evidence.address ?? entry.approval_id;
      const group = accounts.get(key) ?? [];
      group.push(entry);
      accounts.set(key, group);
    }
    for (const group of accounts.values()) {
      group.sort((a, b) => (a.evidence.nonce ?? -1) - (b.evidence.nonce ?? -1));
      for (const entry of group) {
        await this.store
          .locked('human', entry.approval_id, async (client) => {
            const current = await this.store.read('human', entry.approval_id, client);
            if (!current || current.phase !== 'signed') return;
            const reservation = await client.query<{ signed_evidence: Hex | null }>(
              'select signed_evidence from wallet_signature_reservations where signature_id::text=$1',
              [current.evidence.signature_id ?? current.approval_id]
            );
            const raw = reservation.rows[0]?.signed_evidence;
            let { tx_hash: hash, address, nonce } = current.evidence;
            if (raw) {
              const parsed = parseTransaction(raw);
              const sender = (
                await recoverTransactionAddress({
                  serializedTransaction: raw as Parameters<
                    typeof recoverTransactionAddress
                  >[0]['serializedTransaction'],
                })
              ).toLowerCase() as Hex;
              if (
                keccak256(raw) !== hash ||
                (nonce !== undefined && nonce !== parsed.nonce) ||
                (address !== undefined && address.toLowerCase() !== sender)
              )
                throw new Error('human send recovery evidence mismatch');
              nonce = parsed.nonce;
              address = sender;
            }
            current.evidence = { ...current.evidence, address, nonce };
            const missing = [
              ...(nonce == null ? ['nonce'] : []),
              ...(!raw ? ['signed_evidence'] : []),
              ...(!address ? ['address'] : []),
              ...(!hash ? ['tx_hash'] : []),
            ];
            if (nonce == null || !address || !hash) {
              current.evidence.missing = missing;
              await this.end(current, 'absent', client);
              await this.warn(
                current,
                'human send ended absent: recovery evidence missing',
                client
              );
              return;
            }
            const receipt = () =>
              this.rpc.requestForReconciliation<Record<string, unknown> | null>(
                'eth_getTransactionReceipt',
                [hash],
                env.RPC_TIMEOUT_MS
              );
            if ((await receipt()) !== null) {
              await this.end(current, 'settled', client);
              return;
            }
            const count = Number(
              BigInt(
                await this.rpc.requestForReconciliation<Hex>(
                  'eth_getTransactionCount',
                  [address, 'latest'],
                  env.RPC_TIMEOUT_MS
                )
              )
            );
            if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid latest nonce');
            if (count > nonce) {
              await this.end(current, (await receipt()) !== null ? 'settled' : 'replaced', client);
              return;
            }
            if (this.expired(current)) {
              await this.end(current, 'absent', client);
              await this.warn(current, 'human send ended absent: resend window elapsed', client);
              return;
            }
            if (!raw) throw new Error('human send signed evidence is missing');
            try {
              const sent = await this.rpc.requestForReconciliation<Hex>(
                'eth_sendRawTransaction',
                [raw],
                env.RPC_TIMEOUT_MS
              );
              if (sent.toLowerCase() !== hash.toLowerCase())
                throw new Error('human send recovery hash mismatch');
            } catch (error) {
              // A refused resend leaves the receipt and count to decide the outcome on a later pass.
              if (!(error instanceof RpcResponseError)) throw error;
            }
          })
          .catch(async (error: unknown) => {
            await this.warn(
              entry,
              error instanceof RpcTimeoutError
                ? 'human send reconciliation node call timed out'
                : 'human send reconciliation deferred'
            );
          });
      }
    }
  }
  async start(): Promise<void> {
    await this.store.initialize();
    let running: Promise<void> | null = null;
    let timer: NodeJS.Timeout | undefined;
    let scheduled: NodeJS.Immediate | undefined;
    let closed = false;
    const resume = (): void => {
      if (closed || running) return;
      running = this.reconcile()
        .catch(() => this.app.log.warn('human send recovery unavailable'))
        .finally(() => {
          running = null;
        });
    };
    this.app.addHook('onListen', async () => {
      scheduled = setImmediate(resume);
      timer = setInterval(resume, 5_000);
      timer.unref();
    });
    this.app.addHook('onClose', async () => {
      closed = true;
      if (scheduled) clearImmediate(scheduled);
      if (timer) clearInterval(timer);
      await running;
    });
  }
}
