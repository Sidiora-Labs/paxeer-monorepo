import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type Client from '@walletconnect/sign-client';
import type { SignClientOptions, SignClientPort, SignEvents, SignProposal, SignRequest, SignSession } from '../src/walletconnect/adapter.js';
import type { VerificationContext } from '../src/walletconnect/verify.js';
import { METHODS } from '../src/pipeline/methods.js';

const topic = () => randomBytes(32).toString('hex');
const seconds = () => Math.floor(Date.now() / 1000);
export const peer = { name: 'Local dApp', description: 'Connection tests', url: 'https://dapp.example/app', icons: [] };
export const unverified: VerificationContext = { verified: { origin: 'https://dapp.example', validation: 'UNKNOWN', verifyUrl: '' } };
export const attested: VerificationContext = { verified: { origin: 'https://dapp.example', validation: 'VALID', verifyUrl: 'https://verify.example' } };

interface State {
  sessions: SignSession[];
  proposals: SignProposal[];
  requests: SignRequest[];
}
interface Offer { uri: string; proposal: SignProposal; context: VerificationContext }

export class RelayDouble {
  private sequence = 100;
  readonly offers = new Map<string, Offer>();
  readonly clients: DoubleSignClient[] = [];
  readonly responses: Parameters<SignClientPort['respond']>[0][] = [];
  readonly rejections: Parameters<SignClientPort['reject']>[0][] = [];
  readonly approvals: Parameters<SignClientPort['approve']>[0][] = [];
  readonly disconnections: Parameters<SignClientPort['disconnect']>[0][] = [];
  readonly extensions: string[] = [];
  get client() { return this.clients.at(-1)!; }
  nextId() { return ++this.sequence; }

  offer(overrides: Partial<SignProposal> = {}, context = unverified): Offer {
    const pairingTopic = topic();
    const proposal: SignProposal = {
      id: this.nextId(), expiryTimestamp: seconds() + 300, relays: [{ protocol: 'irn' }],
      proposer: { publicKey: topic(), metadata: peer }, pairingTopic,
      requiredNamespaces: { eip155: { chains: ['eip155:125'], methods: [...METHODS], events: ['accountsChanged', 'chainChanged'] } },
      optionalNamespaces: {}, ...overrides,
    };
    const offer = { uri: `wc:${proposal.pairingTopic}@2?relay-protocol=irn&symKey=${topic()}`, proposal, context };
    this.offers.set(proposal.pairingTopic, offer);
    return offer;
  }

  async initialize(options: SignClientOptions = {}) {
    const state = await options.storage?.getItem<State>('test:relay-state') ?? { sessions: [], proposals: [], requests: [] };
    const client = new DoubleSignClient(this, options, structuredClone(state));
    this.clients.push(client);
    return client;
  }
}

export class DoubleSignClient implements SignClientPort {
  private readonly emitter = new EventEmitter();
  transportClosed = false;
  heartbeatStopped = false;
  readonly core = {
    heartbeat: { stop: () => { this.heartbeatStopped = true; } },
    relayer: { transportClose: async () => { this.transportClosed = true; } },
  };
  readonly session = {
    getAll: () => structuredClone(this.state.sessions),
    get: (sessionTopic: string) => {
      const session = this.state.sessions.find(item => item.topic === sessionTopic);
      if (!session) throw new Error('Session not found.');
      return structuredClone(session);
    },
  };
  readonly proposal = { getAll: () => structuredClone(this.state.proposals) };

  constructor(readonly relay: RelayDouble, readonly options: SignClientOptions, private readonly state: State) {}

  on<E extends keyof SignEvents>(event: E, listener: (args: SignEvents[E]) => void) { this.emitter.on(event, listener); }
  off<E extends keyof SignEvents>(event: E, listener: (args: SignEvents[E]) => void) { this.emitter.off(event, listener); }
  emit<E extends keyof SignEvents>(event: E, args: SignEvents[E]) { this.emitter.emit(event, structuredClone(args)); }
  listenerCount() { return this.emitter.eventNames().reduce((count, event) => count + this.emitter.listenerCount(event), 0); }
  async persist() { await this.options.storage?.setItem('test:relay-state', this.state); }
  getPendingSessionRequests = () => structuredClone(this.state.requests);

  pair: SignClientPort['pair'] = async ({ uri }) => {
    const pairingTopic = /^wc:([0-9a-f]{64})@2\?/.exec(uri)?.[1];
    const offer = pairingTopic && this.relay.offers.get(pairingTopic);
    if (!offer || offer.uri !== uri) throw new Error('Invalid pairing URI.');
    this.state.proposals.push(structuredClone(offer.proposal));
    await this.persist();
    this.emit('session_proposal', { id: offer.proposal.id, params: offer.proposal, verifyContext: offer.context });
    return { topic: offer.proposal.pairingTopic, expiry: seconds() + 300, relay: { protocol: 'irn' }, active: true };
  };

  approve: SignClientPort['approve'] = async input => {
    const proposal = this.state.proposals.find(item => item.id === input.id);
    if (!proposal) throw new Error('Proposal not found.');
    this.relay.approvals.push(structuredClone(input));
    const session: SignSession = {
      topic: topic(), pairingTopic: proposal.pairingTopic, relay: { protocol: 'irn' }, expiry: seconds() + 86_400,
      acknowledged: true, controller: topic(), namespaces: structuredClone(input.namespaces),
      requiredNamespaces: proposal.requiredNamespaces, optionalNamespaces: proposal.optionalNamespaces,
      self: { publicKey: topic(), metadata: this.options.metadata! }, peer: proposal.proposer,
    };
    this.state.sessions.push(session);
    this.state.proposals = this.state.proposals.filter(item => item.id !== input.id);
    await this.persist();
    return { topic: session.topic, acknowledged: async () => structuredClone(session) };
  };

  reject: SignClientPort['reject'] = async input => {
    if (!this.state.proposals.some(item => item.id === input.id)) throw new Error('Proposal not found.');
    this.relay.rejections.push(structuredClone(input));
    this.state.proposals = this.state.proposals.filter(item => item.id !== input.id);
    await this.persist();
  };

  respond: SignClientPort['respond'] = async input => {
    const index = this.state.requests.findIndex(item => item.id === input.response.id && item.topic === input.topic);
    if (index < 0 || !this.state.sessions.some(item => item.topic === input.topic)) throw new Error('Pending request not found.');
    this.relay.responses.push(structuredClone(input));
    this.state.requests.splice(index, 1);
    await this.persist();
  };

  extend: SignClientPort['extend'] = async ({ topic: sessionTopic }) => {
    const session = this.state.sessions.find(item => item.topic === sessionTopic);
    if (!session) throw new Error('Session not found.');
    session.expiry = Math.max(session.expiry + 1, seconds() + 7 * 86_400);
    this.relay.extensions.push(sessionTopic);
    await this.persist();
    return { acknowledged: async () => {} };
  };

  disconnect: SignClientPort['disconnect'] = async input => {
    this.relay.disconnections.push(structuredClone(input));
    await this.forget(input.topic);
    this.emit('session_delete', { id: this.relay.nextId(), topic: input.topic });
  };

  async request(sessionTopic: string, method: string, params: unknown = [], chainId = 'eip155:125', id = this.relay.nextId(), context = unverified, expiryTimestamp = seconds() + 300) {
    const request: SignRequest = { topic: sessionTopic, id, params: { chainId, request: { method, params, expiryTimestamp } }, verifyContext: context };
    this.state.requests.push(request);
    await this.persist();
    this.emit('session_request', request);
    return `${sessionTopic}:${id}`;
  }

  async forget(sessionTopic: string) {
    this.state.sessions = this.state.sessions.filter(item => item.topic !== sessionTopic);
    this.state.requests = this.state.requests.filter(item => item.topic !== sessionTopic);
    await this.persist();
  }

  async replace(session: SignSession) {
    this.state.sessions = this.state.sessions.filter(item => item.topic !== session.topic);
    this.state.sessions.push(structuredClone(session));
    await this.persist();
  }

  async expireRequest(id: number) {
    this.state.requests = this.state.requests.filter(item => item.id !== id);
    await this.persist();
    this.emit('session_request_expire', { id });
  }
}

/** Real Sign API validation, storage and encryption with an in-memory relay transport. */
export async function localSignRelay(SignClient: typeof Client, options: SignClientOptions, sessions: SignSession[]) {
  const client = new SignClient(options);
  const published: { topic: string; payload: unknown }[] = [];
  client.core.relayer.publish = async (topic, message) => {
    published.push({ topic, payload: await client.core.crypto.decode(topic, message) });
  };
  client.core.relayer.transportClose = async () => {};
  client.core.verify.resolve = async () => undefined;
  await client.core.crypto.init();
  await client.core.history.init();
  await client.core.expirer.init();
  await client.core.relayer.messages.init();
  await client.core.pairing.init();
  await client.session.init();
  await client.proposal.init();
  await client.pendingRequest.init();
  await client.auth.init();
  for (const session of sessions) {
    await client.core.crypto.setSymKey(randomBytes(32).toString('hex'), session.topic);
    await client.session.set(session.topic, session);
  }
  await client.engine.init();
  const engine = client.engine as unknown as {
    onRelayMessage(event: { topic: string; message: string; publishedAt: number; transportType: string }): Promise<void>;
  };
  return {
    client, published,
    async request(topic: string, method: string, params: unknown = [], chainId = 'eip155:125', id = Date.now()) {
      const payload = { jsonrpc: '2.0', id, method: 'wc_sessionRequest', params: {
        chainId, request: { method, params, expiryTimestamp: seconds() + 300 },
      } };
      const message = await client.core.crypto.encode(topic, payload);
      await engine.onRelayMessage({ topic, message, publishedAt: Date.now(), transportType: 'relay' });
      return `${topic}:${id}`;
    },
  };
}
