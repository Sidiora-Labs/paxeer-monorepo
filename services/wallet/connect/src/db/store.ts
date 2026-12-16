import { readFile } from 'node:fs/promises';
import { Pool, type QueryResultRow } from 'pg';
import type { PairingInput, RelayProposal, RelayRequest, RelaySession, WalletResponse } from '../walletconnect/index.js';
import type { RiskAssessment } from '../risk/index.js';

export type Proposal = RelayProposal & RiskAssessment & { chain_id: number };
export type RequestItem = RelayRequest & RiskAssessment & Pick<RelaySession, 'origin' | 'origin_status'>;
export interface StreamEvent { sequence: string; kind: string; item_id: string; data: Record<string, unknown> }

export class ConnectStore {
  constructor(readonly pool: Pool, readonly now = () => new Date()) {}
  query<T extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = []) {
    return this.pool.query<T>(sql, values);
  }
  async migrate() {
    // Both src/db and dist/db resolve to the package root; SQL is shipped as source.
    const sql = await readFile(new URL('../../src/db/migrations/001_connect.sql', import.meta.url), 'utf8');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(125, 11)');
      await client.query(sql);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async pairing(id: string, input: PairingInput) {
    await this.query('INSERT INTO connect_pairings(id,owner,source,origin,browser_session,created_at) VALUES($1,$2,$3,$4,$5,$6)',
      [id, input.owner, input.source, input.origin, input.browser_session, this.now()]);
  }
  async getPairing(id: string) {
    return (await this.query<{ owner: string; origin: string | null }>('SELECT owner,origin FROM connect_pairings WHERE id=$1', [id])).rows[0];
  }
  async addProposal(owner: string, proposal: Proposal) {
    await this.query(`WITH inserted AS (
      INSERT INTO connect_proposals(id,pairing_id,owner,data,expires_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id,owner,data
    ) INSERT INTO connect_events(owner,kind,item_id,data) SELECT owner,'proposal',id,data FROM inserted`,
      [proposal.id, proposal.pairing_id, owner, proposal, proposal.expires_at]);
  }
  async getProposal(id: string, owner: string) {
    return (await this.query<{ data: Proposal }>('SELECT data FROM connect_proposals WHERE id=$1 AND owner=$2 AND status=\'pending\' AND expires_at > $3', [id, owner, this.now()])).rows[0]?.data;
  }
  async claimProposal(id: string, owner: string, status: string) {
    return (await this.query('UPDATE connect_proposals SET status=$3 WHERE id=$1 AND owner=$2 AND status=\'pending\' AND expires_at > $4 RETURNING id', [id, owner, status, this.now()])).rowCount === 1;
  }
  async saveSession(owner: string, session: RelaySession) {
    await this.query(`INSERT INTO connect_sessions(topic,owner,peer,origin,origin_status,accounts,methods,data,created_at,last_used_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT(topic) DO UPDATE SET data=EXCLUDED.data,accounts=EXCLUDED.accounts,methods=EXCLUDED.methods,
        last_used_at=EXCLUDED.last_used_at,expires_at=EXCLUDED.expires_at
      WHERE connect_sessions.owner=EXCLUDED.owner AND connect_sessions.revoked_at IS NULL`,
    [session.topic, owner, session.peer, session.origin, session.origin_status, JSON.stringify(session.accounts), JSON.stringify(session.methods), session, session.created_at, session.last_used_at, session.expires_at]);
    await this.event(owner, 'session_updated', session.topic, { id: session.topic, ...session });
  }
  async session(topic: string, owner?: string) {
    return (await this.query<{ owner: string; data: RelaySession }>(
      'SELECT owner,data FROM connect_sessions WHERE topic=$1 AND ($2::text IS NULL OR owner=$2) AND revoked_at IS NULL AND expires_at > $3',
      [topic, owner ?? null, this.now()])).rows[0];
  }
  async sessions(owner: string) {
    return (await this.query<{ data: RelaySession }>('SELECT data FROM connect_sessions WHERE owner=$1 AND revoked_at IS NULL AND expires_at > $2 ORDER BY created_at,topic', [owner, this.now()])).rows.map(row => row.data);
  }
  async revoke(topic: string, owner: string, reason: string) {
    const revoked = await this.query(`WITH revoked AS (
      UPDATE connect_sessions SET revoked_at=$3 WHERE topic=$1 AND owner=$2 AND revoked_at IS NULL RETURNING topic,owner
    ) INSERT INTO connect_revocations(topic,owner,reason,created_at) SELECT topic,owner,$4,$3 FROM revoked RETURNING topic`,
    [topic, owner, this.now(), reason]);
    if (revoked.rowCount) await this.event(owner, 'session_deleted', topic, { id: topic, topic, reason });
    return revoked.rowCount === 1;
  }
  async addRequest(owner: string, request: RequestItem, pending = true) {
    const result = await this.query(`WITH inserted AS (
      INSERT INTO connect_requests(id,topic,owner,data,expires_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id,owner,data
    ), emitted AS (
      INSERT INTO connect_events(owner,kind,item_id,data) SELECT owner,'request',id,data FROM inserted WHERE $6 RETURNING sequence
    ) SELECT id FROM inserted`,
      [request.id, request.topic, owner, request, request.expires_at, pending]);
    return result.rowCount === 1;
  }
  async claimRequest(id: string, owner: string, response: WalletResponse, allowExpired = false, expired = false) {
    const claimed = (await this.query<{ data: RequestItem }>(`WITH claimed AS (
      UPDATE connect_requests SET status=$4,response=$3,answered_at=$5
      WHERE id=$1 AND owner=$2 AND status='pending' AND (expires_at > $5 OR $6)
      RETURNING id,owner,data
    ), emitted AS (
      INSERT INTO connect_events(owner,kind,item_id,data)
      SELECT owner,'expired',id,jsonb_build_object('id',id,'topic',data->>'topic') FROM claimed WHERE $4='expired'
    ) SELECT data FROM claimed`, [id, owner, response, expired ? 'expired' : 'answered', this.now(), allowExpired])).rows[0]?.data;
    if (claimed) return claimed;
    // A retry can only deliver the immutable answer already chosen by this account.
    return (await this.query<{ data: RequestItem }>(`SELECT data FROM connect_requests
      WHERE id=$1 AND owner=$2 AND response=$3::jsonb AND delivered_at IS NULL`, [id, owner, response])).rows[0]?.data;
  }
  async deliverRequest(id: string, deliver: (request: RequestItem, response: WalletResponse) => Promise<void>) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // The response is committed before delivery; this lock serializes delivery across service instances.
      const row = (await client.query<{ data: RequestItem; response: WalletResponse }>(`SELECT data,response
        FROM connect_requests WHERE id=$1 AND response IS NOT NULL AND delivered_at IS NULL FOR UPDATE`, [id])).rows[0];
      if (row) {
        await deliver(row.data, row.response);
        await client.query('UPDATE connect_requests SET delivered_at=$2 WHERE id=$1', [id, this.now()]);
      }
      await client.query('COMMIT');
      return row?.data;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async touch(topic: string) {
    await this.query(`UPDATE connect_sessions SET last_used_at=$2::text::timestamptz,data=jsonb_set(data,'{last_used_at}',to_jsonb($2::text)) WHERE topic=$1`, [topic, this.now().toISOString()]);
  }
  async event(owner: string, kind: string, id: string, data: object) {
    await this.query('INSERT INTO connect_events(owner,kind,item_id,data) VALUES($1,$2,$3,$4)', [owner, kind, id, { ...data, id }]);
  }
  async replay(owner: string, after?: string, pending = false) {
    return (await this.query<StreamEvent>(`SELECT sequence::text,kind,item_id,data FROM connect_events e WHERE owner=$1
      AND (kind <> 'proposal' OR EXISTS(SELECT 1 FROM connect_proposals p WHERE p.id=e.item_id AND p.status='pending' AND p.expires_at > $4))
      AND (kind <> 'request' OR EXISTS(SELECT 1 FROM connect_requests r JOIN connect_sessions s ON r.topic=s.topic WHERE r.id=e.item_id AND r.status='pending' AND r.expires_at > $4 AND s.revoked_at IS NULL AND s.expires_at > $4)) AND (
      ($2::bigint IS NOT NULL AND sequence > $2::bigint) OR ($3 AND (
        (kind='proposal' AND EXISTS(SELECT 1 FROM connect_proposals p WHERE p.id=e.item_id AND p.status='pending' AND p.expires_at > $4)) OR
        (kind='request' AND EXISTS(SELECT 1 FROM connect_requests r JOIN connect_sessions s ON r.topic=s.topic WHERE r.id=e.item_id AND r.status='pending' AND r.expires_at > $4 AND s.revoked_at IS NULL AND s.expires_at > $4))
      ))) ORDER BY sequence`, [owner, after ?? null, pending, this.now()])).rows;
  }
  async latestSequence(owner: string) {
    return (await this.query<{ sequence: string }>('SELECT COALESCE(MAX(sequence),0)::text AS sequence FROM connect_events WHERE owner=$1', [owner])).rows[0]!.sequence;
  }
  async close() { await this.pool.end(); }
}
