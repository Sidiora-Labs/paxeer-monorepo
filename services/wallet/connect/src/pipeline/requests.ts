import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { ConnectStore, RequestItem } from '../db/store.js';
import type { RiskAssessor } from '../risk/index.js';
import type { RelayEvent, RelayRequest, WalletConnectAdapter, WalletResponse } from '../walletconnect/index.js';
import { allowedMethod, METHODS } from './methods.js';

export class RequestPipeline {
  constructor(readonly store: ConnectStore, readonly relay: WalletConnectAdapter, readonly risk: RiskAssessor,
    private readonly log: Pick<FastifyBaseLogger, 'warn'>) {}
  private logBlocklistedOrigin(kind: 'proposal' | 'request', origin: string) {
    // Hash untrusted origin metadata; never log pairing secrets, identity or request payloads.
    this.log.warn({ event: 'connect_origin_refused', reason: 'blocklisted', kind,
      origin_hash: createHash('sha256').update(origin).digest('hex') }, 'Connection refused: blocklisted origin.');
  }
  async receive(event: RelayEvent) {
    if (event.type === 'request') return this.request(event.request);
    if (event.type === 'proposal') {
      const proposal = event.proposal;
      const pairing = await this.store.getPairing(proposal.pairing_id);
      if (!pairing) return;
      if (proposal.chains.length !== 1 || proposal.chains[0] !== 'eip155:125' || proposal.methods.some(method => !METHODS.some(value => value === method))) {
        await this.relay.reject(proposal.id, '4200: Unsupported method or chain.');
        return;
      }
      const origin = pairing.origin ?? proposal.origin;
      const origin_status = pairing.origin ? 'verified' : proposal.origin_status === 'attested' ? 'attested' : 'unverified';
      const assessment = await this.risk.assess({ origin, origin_status, owner: pairing.owner, chain_id: 125 });
      if (assessment.risk.includes('blocklisted')) {
        this.logBlocklistedOrigin('proposal', origin);
        await this.relay.reject(proposal.id, 'Origin is blocklisted.');
        return;
      }
      await this.store.addProposal(pairing.owner, { ...proposal, origin, origin_status, ...assessment, chain_id: 125 });
    } else if (event.type === 'session_updated') {
      const current = await this.store.session(event.session.topic);
      if (current) {
        // Relay updates cannot expand the wallet's approved account or method scope.
        await this.store.saveSession(current.owner, { ...current.data, expires_at: event.session.expires_at });
      }
    } else if (event.type === 'session_deleted') {
      const current = await this.store.session(event.topic);
      if (current) await this.revoke(current.owner, event.topic, false);
    } else if (event.type === 'expired') {
      await this.expire(event.id);
    }
  }
  async request(request: RelayRequest) {
    const session = await this.store.session(request.topic);
    if (!session) return;
    const expires_at = new Date(Math.min(Date.parse(request.expires_at), this.store.now().getTime() + 5 * 60_000)).toISOString();
    const base: RequestItem = { ...request, expires_at, origin: session.data.origin, origin_status: session.data.origin_status, risk: [] };
    if (!allowedMethod(request.method, request.params, request.chain_id) || !session.data.methods.includes(request.method)) {
      if (await this.store.addRequest(session.owner, base, false)) {
        await this.answer(session.owner, request.id, { error: { code: 4200, message: 'Unsupported method or chain.' } }, true);
      }
      return;
    }
    if (Date.parse(expires_at) <= this.store.now().getTime()) {
      if (await this.store.addRequest(session.owner, base, false)) await this.expire(request.id);
      return;
    }
    const assessment = await this.risk.assess({ ...base, owner: session.owner });
    if (assessment.risk.includes('blocklisted')) {
      this.logBlocklistedOrigin('request', base.origin);
      if (await this.store.addRequest(session.owner, { ...base, ...assessment }, false)) {
        await this.answer(session.owner, request.id, { error: { code: 4001, message: 'Origin is blocklisted.' } }, true);
      }
      await this.revoke(session.owner, request.topic, true, 'Origin is blocklisted.');
      return;
    }
    if (request.method === 'eth_sendTransaction' && !assessment.simulation) {
      throw Object.assign(new Error('Transaction simulation is unavailable.'), { statusCode: 503 });
    }
    await this.store.addRequest(session.owner, { ...base, ...assessment });
  }
  async answer(owner: string, id: string, response: WalletResponse, allowExpired = false, expired = false) {
    // Persist the wallet's choice independently of relay acknowledgement so failures remain recoverable.
    const request = await this.store.claimRequest(id, owner, response, allowExpired, expired);
    if (!request) throw Object.assign(new Error('Request expired, answered or not found.'), { statusCode: 409 });
    await this.deliver(id);
  }
  private async deliver(id: string) {
    const request = await this.store.deliverRequest(id, (item, response) => this.relay.respond(item.topic, item.id, response));
    if (request) await this.store.touch(request.topic);
  }
  async retryDeliveries() {
    const pending = await this.store.query<{ id: string }>(
      'SELECT id FROM connect_requests WHERE response IS NOT NULL AND delivered_at IS NULL ORDER BY answered_at,id');
    for (const request of pending.rows) {
      try { await this.deliver(request.id); }
      catch { this.log.warn('Connection response delivery will be retried.'); }
    }
  }
  async expire(id?: string) {
    const requests = await this.store.query<{ id: string; owner: string }>(
      "SELECT id,owner FROM connect_requests WHERE status='pending' AND (($1::text IS NULL AND expires_at <= $2) OR id=$1)", [id ?? null, this.store.now()]);
    for (const request of requests.rows) {
      await this.answer(request.owner, request.id, { error: { code: -32000, message: 'Request expired.' } }, true, true);
    }
    const proposals = await this.store.query<{ id: string; owner: string }>(
      "UPDATE connect_proposals SET status='expired' WHERE status='pending' AND (($1::text IS NULL AND expires_at <= $2) OR id=$1) RETURNING id,owner", [id ?? null, this.store.now()]);
    for (const proposal of proposals.rows) await this.store.event(proposal.owner, 'expired', proposal.id, { id: proposal.id });
  }
  async revoke(owner: string, topic: string, disconnect = true, reason = 'Disconnected by wallet.') {
    if (!await this.store.revoke(topic, owner, reason)) return;
    try {
      const pending = await this.store.query<{ id: string }>("SELECT id FROM connect_requests WHERE topic=$1 AND owner=$2 AND status='pending'", [topic, owner]);
      const failures: unknown[] = [];
      for (const request of pending.rows) {
        try { await this.answer(owner, request.id, { error: { code: 4001, message: reason } }, true); }
        catch (error) { failures.push(error); }
      }
      if (failures.length) throw new AggregateError(failures, 'Pending request delivery failed.');
    } finally {
      if (disconnect) await this.relay.disconnect(topic);
    }
  }
}
