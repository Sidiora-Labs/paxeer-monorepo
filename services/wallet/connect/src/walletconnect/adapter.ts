import { SignClient } from '@walletconnect/sign-client';
import type Client from '@walletconnect/sign-client';
import { getInternalError } from '@walletconnect/utils';
import type { ConnectConfig } from '../config.js';
import { allowedMethod, METHODS } from '../pipeline/methods.js';
import {
  WalletConnectUnavailableError, type PairingInput, type ProposalApproval, type RelayEvent,
  type RelayProposal, type RelaySession, type WalletConnectAdapter, type WalletResponse,
} from './index.js';
import { SessionSync, sameScope } from './session-sync.js';
import { verificationOrigin, type VerificationContext } from './verify.js';

export type SignSession = ReturnType<Client['session']['get']>;
export type SignProposal = ReturnType<Client['proposal']['get']>;
export type SignRequest = ReturnType<Client['getPendingSessionRequests']>[number];
export interface SignEvents {
  session_proposal: { id: number; params: SignProposal; verifyContext: VerificationContext };
  session_request: SignRequest;
  session_update: { id: number; topic: string; params: { namespaces: SignSession['namespaces'] } };
  session_extend: { id: number; topic: string };
  session_delete: { id: number; topic: string };
  session_expire: { topic: string };
  proposal_expire: { id: number };
  session_request_expire: { id: number };
}
export type SignClientPort = Pick<Client, 'pair' | 'approve' | 'reject' | 'respond' | 'extend' | 'disconnect' | 'getPendingSessionRequests'> & {
  engine?: Client['engine'];
  session: Pick<Client['session'], 'getAll' | 'get'>;
  proposal: Pick<Client['proposal'], 'getAll'>;
  core: {
    heartbeat: Pick<Client['core']['heartbeat'], 'stop'>;
    relayer: Pick<Client['core']['relayer'], 'transportClose'>;
  };
  on<E extends keyof SignEvents>(event: E, listener: (args: SignEvents[E]) => void): void;
  off<E extends keyof SignEvents>(event: E, listener: (args: SignEvents[E]) => void): void;
};
export type SignClientOptions = NonNullable<Parameters<typeof SignClient.init>[0]>;

const unsupported = { code: 4200, message: 'Unsupported method or chain.' };
const disconnected = { code: 6000, message: 'Disconnected by wallet.' };
const unique = (values: string[]) => [...new Set(values)];
const requestId = (request: Pick<SignRequest, 'topic' | 'id'>) => `${request.topic}:${request.id}`;

function policyError(message = unsupported.message) {
  return Object.assign(new Error(message), { code: 4200, statusCode: 400 });
}

function mapRequestValidation(client: SignClientPort): () => void {
  if (!client.engine) return () => {};
  // Sign client 2.26.1 rejects namespace violations before emitting session_request.
  // Keep its validation and error delivery, changing only these two refusal codes.
  type Validate = (params: Parameters<Client['request']>[0]) => Promise<void>;
  const engine = client.engine as unknown as { isValidRequest: Validate };
  const validate = engine.isValidRequest;
  if (typeof validate !== 'function') throw new WalletConnectUnavailableError();
  const mapped: Validate = async params => {
    try { await validate.call(engine, params); }
    catch (error) {
      if (error instanceof Error && [
        `request() chainId: ${params?.chainId}`,
        `request() method: ${params?.request?.method}`,
      ].some(context => error.message === getInternalError('MISSING_OR_INVALID', context).message)) {
        throw { ...unsupported };
      }
      throw error;
    }
  };
  engine.isValidRequest = mapped;
  return () => { if (engine.isValidRequest === mapped) engine.isValidRequest = validate; };
}

function proposalScope(proposal: SignProposal) {
  const methods: string[] = [];
  const events: string[] = [];
  let supported = false;
  for (const [required, namespaces] of [[true, proposal.requiredNamespaces], [false, proposal.optionalNamespaces]] as const) {
    for (const [key, namespace] of Object.entries(namespaces ?? {})) {
      const chains = key.includes(':') ? [key] : namespace.chains ?? [];
      if (required && (key.split(':')[0] !== 'eip155' || !chains.length || chains.some(chain => chain !== 'eip155:125')
        || namespace.methods.some(method => !METHODS.some(value => value === method)))) throw policyError();
      if (key.split(':')[0] !== 'eip155' || !chains.includes('eip155:125')) continue;
      supported = true;
      methods.push(...namespace.methods.filter(method => METHODS.some(value => value === method)));
      events.push(...namespace.events);
    }
  }
  if (!supported || !methods.length) throw policyError();
  return { chains: ['eip155:125'], methods: unique(methods), events: unique(events) };
}

export class RelayWalletConnectAdapter implements WalletConnectAdapter {
  private healthy = true;
  private closed = false;
  private initialization?: Promise<SignClientPort>;
  private client?: SignClientPort;
  private queue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(event: RelayEvent) => void>();
  private readonly removers: (() => void)[] = [];
  private readonly proposals = new Map<string, { native: SignProposal; relay: RelayProposal }>();
  private readonly pending = new Map<string, SignRequest>();
  private readonly live = new Map<string, RelaySession>();
  private readonly sync?: SessionSync;

  constructor(private readonly config: ConnectConfig, private readonly initialize: (options: SignClientOptions) => Promise<SignClientPort> = options => SignClient.init(options),
    private readonly now = () => new Date()) {
    if (config.databaseUrl) this.sync = new SessionSync(config.databaseUrl, now);
  }

  get available() { return Boolean(this.config.walletConnectProjectId?.trim()) && this.healthy && !this.closed; }

  private ready(): Promise<SignClientPort> {
    if (!this.available) return Promise.reject(new WalletConnectUnavailableError());
    this.initialization ??= this.start().catch(() => {
      this.healthy = false;
      throw new WalletConnectUnavailableError();
    });
    return this.initialization;
  }

  private async start() {
    await this.sync?.prepare();
    const client = await this.initialize({
      projectId: this.config.walletConnectProjectId,
      relayUrl: this.config.walletConnectRelayUrl,
      storage: this.sync?.storage,
      customStoragePrefix: 'paxeer-connect',
      logger: 'silent',
      telemetryEnabled: false,
      signConfig: { disableRequestQueue: true },
      metadata: { name: 'Paxeer Wallet', description: 'Paxeer wallet connections', url: 'https://paxportwallet.com', icons: [] },
    });
    this.client = client;
    this.removers.push(mapRequestValidation(client));
    this.bind(client, 'session_proposal', event => this.receiveProposal(client, event.params, event.verifyContext));
    this.bind(client, 'session_request', event => this.receiveRequest(client, event));
    this.bind(client, 'session_update', event => this.updateSession(client, event.topic));
    this.bind(client, 'session_extend', event => this.updateSession(client, event.topic));
    this.bind(client, 'session_delete', event => this.deleted(event.topic));
    this.bind(client, 'session_expire', event => this.deleted(event.topic));
    this.bind(client, 'proposal_expire', event => {
      this.proposals.delete(String(event.id));
      this.emit({ type: 'expired', id: String(event.id) });
    });
    this.bind(client, 'session_request_expire', event => {
      for (const [id, request] of this.pending) {
        if (request.id === event.id) this.emit({ type: 'expired', id });
      }
    });
    const sessions = client.session.getAll().map(session => this.mapSession(session));
    const restored = this.sync
      ? await this.sync.reconcile(sessions, topic => client.disconnect({ topic, reason: disconnected }))
      : [];
    // Without durable approval records a restored relay session must be closed.
    if (!this.sync) for (const session of sessions) await client.disconnect({ topic: session.topic, reason: disconnected });
    for (const session of restored) this.live.set(session.topic, session);
    for (const proposal of client.proposal.getAll()) await this.receiveProposal(client, proposal);
    for (const request of client.getPendingSessionRequests()) {
      const saved = this.sync && (await this.sync.store.query<{ status: string; response: WalletResponse | null }>(
        'SELECT status,response FROM connect_requests WHERE id=$1 AND topic=$2', [requestId(request), request.topic])).rows[0];
      if (saved && saved.status !== 'pending') {
        if (saved.response) {
          // The broker delivers durable answers and records delivery in one transaction.
          this.pending.set(requestId(request), request);
        } else {
          await client.respond({ topic: request.topic, response: { jsonrpc: '2.0', id: request.id,
            error: { code: -32000, message: 'Request expired.' } } });
        }
      } else {
        await this.receiveRequest(client, request);
      }
    }
    return client;
  }

  private bind<E extends keyof SignEvents>(client: SignClientPort, name: E, handler: (event: SignEvents[E]) => void | Promise<void>) {
    const listener = (event: SignEvents[E]) => {
      this.queue = this.queue.then(async () => {
        await this.initialization;
        if (!this.closed) await handler(event);
      }).catch(() => { this.healthy = false; });
    };
    client.on(name, listener);
    this.removers.push(() => client.off(name, listener));
  }

  private emit(event: RelayEvent) { for (const listener of this.listeners) listener(event); }

  private async receiveProposal(client: SignClientPort, native: SignProposal, context?: VerificationContext) {
    if (this.proposals.has(String(native.id))) return;
    let scope: ReturnType<typeof proposalScope>;
    try { scope = proposalScope(native); }
    catch { await client.reject({ id: native.id, reason: unsupported }); return; }
    if (native.expiryTimestamp * 1000 <= this.now().getTime()) return;
    const peer = native.proposer.metadata;
    const relay: RelayProposal = {
      id: String(native.id), pairing_id: native.pairingTopic,
      peer: { name: peer.name, url: peer.url, icons: [...peer.icons] },
      ...verificationOrigin(peer.url, context), ...scope,
      expires_at: new Date(native.expiryTimestamp * 1000).toISOString(),
    };
    this.proposals.set(relay.id, { native, relay });
    this.emit({ type: 'proposal', proposal: relay });
  }

  private async receiveRequest(client: SignClientPort, request: SignRequest) {
    const id = requestId(request);
    if (this.pending.has(id)) return;
    const chain = request.params.chainId === 'eip155:125' ? 125 : 0;
    const { method, params, expiryTimestamp } = request.params.request;
    const session = this.live.get(request.topic);
    if (!allowedMethod(method, params, chain) || (session && !session.methods.includes(method))) {
      await client.respond({ topic: request.topic, response: { id: request.id, jsonrpc: '2.0', error: unsupported } });
      return;
    }
    if (!session || Date.parse(session.expires_at) <= this.now().getTime()) {
      await client.respond({ topic: request.topic, response: { id: request.id, jsonrpc: '2.0', error: { code: 4001, message: 'Connection is no longer available.' } } });
      return;
    }
    const verification = verificationOrigin(session.peer.url, request.verifyContext);
    if (session.origin_status === 'unverified' && verification.origin_status === 'attested' && verification.origin === session.origin) {
      session.origin_status = 'attested';
      await this.sync?.store.query(`UPDATE connect_sessions SET origin_status='attested',data=jsonb_set(data,'{origin_status}','"attested"')
        WHERE topic=$1 AND origin=$2 AND origin_status='unverified' AND revoked_at IS NULL`, [session.topic, session.origin]);
    }
    this.pending.set(id, request);
    this.emit({ type: 'request', request: { id, topic: request.topic, method, params, chain_id: chain,
      expires_at: new Date(Math.min(expiryTimestamp === undefined ? Infinity : expiryTimestamp * 1000, this.now().getTime() + 300_000)).toISOString() } });
  }

  private mapSession(session: SignSession, previous?: RelaySession): RelaySession {
    const namespaces = Object.values(session.namespaces);
    const accounts = unique(namespaces.flatMap(namespace => namespace.accounts));
    const peer = session.peer.metadata;
    return {
      topic: session.topic, peer: { name: peer.name, url: peer.url, icons: [...peer.icons] },
      ...verificationOrigin(peer.url),
      ...(previous ? { origin: previous.origin, origin_status: previous.origin_status } : {}),
      accounts, chains: unique([...accounts.map(account => account.split(':').slice(0, 2).join(':')),
        ...Object.entries(session.namespaces).flatMap(([key, namespace]) => [
          ...(namespace.chains ?? []), ...(key.includes(':') || key !== 'eip155' ? [key] : []),
        ])]),
      methods: unique(namespaces.flatMap(namespace => namespace.methods)), events: unique(namespaces.flatMap(namespace => namespace.events)),
      created_at: previous?.created_at ?? this.now().toISOString(), last_used_at: previous?.last_used_at ?? this.now().toISOString(),
      expires_at: new Date(session.expiry * 1000).toISOString(),
    };
  }

  private async updateSession(client: SignClientPort, topic: string) {
    const previous = this.live.get(topic);
    if (!previous) return;
    const session = this.mapSession(client.session.get(topic), previous);
    if (!sameScope(previous, session)) {
      await client.disconnect({ topic, reason: unsupported });
      this.deleted(topic);
      return;
    }
    this.live.set(topic, session);
    this.emit({ type: 'session_updated', session });
  }

  private deleted(topic: string) {
    this.live.delete(topic);
    // Keep pending IDs until the broker returns its refusal for each request.
    this.emit({ type: 'session_deleted', topic });
  }

  async pair(input: PairingInput) {
    const client = await this.ready();
    const pairing = await client.pair({ uri: input.uri });
    return { pairing_id: pairing.topic };
  }

  async approve(id: string, approval: ProposalApproval) {
    const client = await this.ready();
    const proposal = this.proposals.get(id);
    if (!proposal || Date.parse(proposal.relay.expires_at) <= this.now().getTime()) throw policyError('Pending proposal not found.');
    if (approval.accounts.length !== 1 || !/^eip155:125:0x[0-9a-fA-F]{40}$/.test(approval.accounts[0]!) || !approval.methods.length
      || approval.methods.some(method => !proposal.relay.methods.includes(method)) || approval.events.some(event => !proposal.relay.events.includes(event))
      || Object.values(proposal.native.requiredNamespaces).some(namespace => namespace.methods.some(method => !approval.methods.includes(method))
        || namespace.events.some(event => !approval.events.includes(event)))) throw policyError();
    const approved = await client.approve({ id: proposal.native.id,
      namespaces: { eip155: { chains: ['eip155:125'], accounts: [...approval.accounts], methods: [...approval.methods], events: [...approval.events] } } });
    const native = await approved.acknowledged();
    const session = { ...this.mapSession(native), origin: proposal.relay.origin, origin_status: proposal.relay.origin_status };
    if (!sameScope(session, { ...session, ...approval, chains: ['eip155:125'] })) {
      await client.disconnect({ topic: native.topic, reason: unsupported });
      throw policyError();
    }
    this.proposals.delete(id);
    this.live.set(session.topic, session);
    return session;
  }

  async reject(id: string, reason = 'User rejected the connection.') {
    const client = await this.ready();
    const proposal = this.proposals.get(id);
    if (!proposal) throw policyError('Pending proposal not found.');
    const match = /^(4001|4200):\s*(.*)$/.exec(reason);
    await client.reject({ id: proposal.native.id, reason: { code: match ? Number(match[1]) : 4001, message: match?.[2] ?? reason } });
    this.proposals.delete(id);
  }

  async respond(topic: string, id: string, response: WalletResponse) {
    const client = await this.ready();
    const request = this.pending.get(id);
    if (!request || request.topic !== topic) throw Object.assign(new Error('Pending request not found.'), { statusCode: 409 });
    if (!client.session.getAll().some(session => session.topic === topic)
      || !client.getPendingSessionRequests().some(item => item.topic === topic && item.id === request.id)) {
      this.pending.delete(id);
      if (response.error) return;
      throw Object.assign(new Error('Request expired or connection ended.'), { statusCode: 409 });
    }
    await client.respond({ topic, response: { jsonrpc: '2.0', id: request.id, ...response } });
    this.pending.delete(id);
    // Delivery is complete even if renewal fails; the next use retries renewal.
    if (this.live.has(topic)) await this.extend(topic).catch(() => {});
  }

  async extend(topic: string) {
    const client = await this.ready();
    if (!this.live.has(topic)) return;
    const extension = await client.extend({ topic });
    await extension.acknowledged();
    const previous = this.live.get(topic);
    if (previous) previous.last_used_at = this.now().toISOString();
    await this.updateSession(client, topic);
  }

  async disconnect(topic: string) {
    const client = await this.ready();
    if (client.session.getAll().some(session => session.topic === topic)) await client.disconnect({ topic, reason: disconnected });
    this.deleted(topic);
    for (const [id, request] of this.pending) if (request.topic === topic) this.pending.delete(id);
  }

  async sessions() { await this.ready(); return structuredClone([...this.live.values()]); }

  subscribe(listener: (event: RelayEvent) => void) {
    this.listeners.add(listener);
    void this.ready().catch(() => {});
    return () => { this.listeners.delete(listener); };
  }

  async drain() { await this.ready(); await this.queue; }

  async close() {
    this.closed = true;
    try { await this.initialization; } catch { /* Initialization failure still needs local cleanup. */ }
    await this.queue;
    for (const remove of this.removers) remove();
    this.listeners.clear();
    this.client?.core.heartbeat.stop();
    try { await this.client?.core.relayer.transportClose(); }
    finally { await this.sync?.close(); }
  }
}
