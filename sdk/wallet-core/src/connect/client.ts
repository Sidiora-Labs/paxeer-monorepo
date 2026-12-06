import { followConnectEvents, type ConnectSubscription } from './events.js';
import {
  ConnectError, connectAddress, connectBaseUrl, connectRequest, signInWithSiwe,
  type ConnectFetch, type ConnectIdentity, type ConnectSignIn,
} from './siwe.js';
import {
  CONNECT_METHODS, toApprovalRequest, type ConnectMethod, type DappContext,
  type DappRequest, type OriginStatus,
} from './to-approval.js';

export interface ConnectPeer { name: string; url: string; icons: string[] }
export interface ConnectSession {
  topic: string;
  peer: ConnectPeer;
  origin: string;
  origin_status: OriginStatus;
  accounts: string[];
  chains: string[];
  methods: string[];
  events?: string[];
  created_at: string;
  last_used_at: string;
  expires_at: string;
}
export interface ConnectProposal extends DappContext {
  id: string;
  pairing_id: string;
  peer: ConnectPeer;
  chains: string[];
  methods: string[];
  events: string[];
}
export type ConnectResponse =
  | { result: unknown; error?: never }
  | { error: { code: number; message: string }; result?: never };
export type ConnectEvent = { id: string; account: string } & (
  | { type: 'proposal'; data: ConnectProposal }
  | { type: 'request'; data: DappRequest }
  | { type: 'session_updated'; data: ConnectSession & { id: string } }
  | { type: 'session_deleted'; data: { id: string; topic: string; reason?: string } }
  | { type: 'expired'; data: { id: string; topic?: string } }
);

export interface ConnectClientOptions {
  baseUrl: string;
  signIn: ConnectSignIn;
  fetch: ConnectFetch;
  now?: () => number;
}

export function createConnectClient(options: ConnectClientOptions) {
  const base = `${connectBaseUrl(options.baseUrl)}/v1/connect`;
  const now = options.now ?? Date.now;
  const identities = new Map<string, ConnectIdentity>();
  const signingIn = new Map<string, Promise<ConnectIdentity>>();
  const streams = new Set<ConnectSubscription>();
  const pending = new Map<string, { account: string; data: DappRequest | ConnectProposal; type: 'request' | 'proposal'; generation: number }>();
  let active: string | null = null;
  let generation = 0;
  let closed = false;
  const key = (account: string, type: 'proposal' | 'request', id: string) => `${account}:${type}:${id}`;
  const accountOrActive = (address?: string): string => {
    if (closed) throw new ConnectError('The connection client is closed.', 4001);
    if (!address && !active) throw new ConnectError('An active account is required.', 4001);
    return connectAddress(address ?? active!);
  };
  const assertActive = (account: string, expectedGeneration?: number) => {
    if (closed || active !== account || (expectedGeneration !== undefined && generation !== expectedGeneration)) {
      throw new ConnectError('This account is not active.', 4001);
    }
  };
  const identity = (account: string): ConnectIdentity => {
    const current = identities.get(account);
    if (!current || Date.parse(current.expires_at) <= now()) {
      identities.delete(account);
      throw new ConnectError('Sign in to your wallet connections again.', 401, 401);
    }
    return current;
  };
  const request = async <T>(account: string, path: string, method: string, body?: unknown): Promise<T> => {
    const current = identity(account);
    try {
      return await connectRequest<T>(options.fetch, `${base}${path}`, method, body, current.token);
    } catch (error) {
      if (error instanceof ConnectError && error.status === 401 && identities.get(account) === current) identities.delete(account);
      throw error;
    }
  };
  const reject = async (id: string, reason?: string, address?: string) => {
    const account = accountOrActive(address);
    await request<void>(account, `/proposals/${encodeURIComponent(id)}/reject`, 'POST', reason === undefined ? {} : { reason });
    pending.delete(key(account, 'proposal', id));
  };
  const respond = async (id: string, response: ConnectResponse, address?: string) => {
    const account = accountOrActive(address);
    const item = pending.get(key(account, 'request', id));
    if ('result' in response) {
      assertActive(account, item?.generation);
      if (!item || item.type !== 'request') throw new ConnectError('The dApp request is no longer pending.', 4001);
      if (Date.parse(item.data.expires_at) <= now()) throw new ConnectError('The dApp request has expired.', 4001);
      const approval = toApprovalRequest(item.data as DappRequest);
      if (approval.account && approval.account !== account) throw new ConnectError('This account is not active.', 4001);
    }
    await request<void>(account, `/requests/${encodeURIComponent(id)}/respond`, 'POST', response);
    pending.delete(key(account, 'request', id));
  };
  const refuse = async (item: { account: string; data: DappRequest | ConnectProposal; type: 'request' | 'proposal' }, error: ConnectError) => {
    try {
      if (item.type === 'proposal') await reject(item.data.id, error.message, item.account);
      else await respond(item.data.id, { error: { code: error.code, message: error.message } }, item.account);
    } catch (cause) {
      if (!(cause instanceof ConnectError) || (cause.status !== 404 && cause.status !== 409)) throw cause;
      pending.delete(key(item.account, item.type, item.data.id));
    }
  };

  return {
    async setActiveAccount(address: string | null): Promise<void> {
      const next = address === null ? null : accountOrActive(address);
      if (next === active) return;
      active = next;
      generation++;
      await Promise.all([...pending.values()].filter(item => item.generation !== generation)
        .map(item => refuse(item, new ConnectError('The active account changed.', 4001))));
    },
    get activeAccount(): string | null { return active; },
    async signIn(address?: string): Promise<ConnectIdentity> {
      const account = accountOrActive(address);
      assertActive(account);
      const existing = identities.get(account);
      if (existing && Date.parse(existing.expires_at) > now()) return { ...existing };
      const signing = signingIn.get(account);
      if (signing) return { ...await signing };
      const currentGeneration = generation;
      const promise = signInWithSiwe({ ...options, address: account, assertActive: () => assertActive(account, currentGeneration) });
      signingIn.set(account, promise);
      try {
        const signed = await promise;
        assertActive(account, currentGeneration);
        identities.set(account, signed);
        return { ...signed };
      } finally { signingIn.delete(account); }
    },
    signedInAccounts(): string[] {
      return [...identities.values()].filter(item => Date.parse(item.expires_at) > now()).map(item => item.address);
    },
    token(address?: string): string { return identity(accountOrActive(address)).token; },
    async pair(input: { uri: string; source: 'paste' | 'scan' | 'deeplink' }, address?: string): Promise<{ pairing_id: string }> {
      const account = accountOrActive(address);
      assertActive(account);
      return request(account, '/pairings', 'POST', input);
    },
    async approve(id: string, approval: { methods: readonly ConnectMethod[]; events: readonly string[] }, address?: string): Promise<ConnectSession> {
      const account = accountOrActive(address);
      const item = pending.get(key(account, 'proposal', id));
      assertActive(account, item?.generation);
      if (!item || item.type !== 'proposal' || Date.parse(item.data.expires_at) <= now()) {
        throw new ConnectError('The connection proposal is no longer pending.', 4001);
      }
      const proposal = item.data as ConnectProposal;
      if (!approval.methods.length || approval.methods.some(method => !CONNECT_METHODS.includes(method) || !proposal.methods.includes(method)) ||
        approval.events.some(event => !proposal.events.includes(event))) {
        throw new ConnectError('Approval exceeds the connection proposal.', 4200);
      }
      const answer = await request<{ session: ConnectSession }>(account, `/proposals/${encodeURIComponent(id)}/approve`, 'POST', {
        accounts: [`eip155:125:${account}`], methods: approval.methods, events: approval.events,
      });
      pending.delete(key(account, 'proposal', id));
      return answer.session;
    },
    reject,
    respond,
    async sessions(address?: string): Promise<ConnectSession[]> {
      const answer = await request<{ sessions: ConnectSession[] }>(accountOrActive(address), '/sessions', 'GET');
      return answer.sessions;
    },
    async revoke(topic: string, address?: string): Promise<void> {
      const account = accountOrActive(address);
      await request<void>(account, `/sessions/${encodeURIComponent(topic)}`, 'DELETE');
      for (const [id, item] of pending) {
        if (item.account === account && item.type === 'request' && (item.data as DappRequest).topic === topic) pending.delete(id);
      }
    },
    async revokeAll(address?: string): Promise<void> {
      const account = accountOrActive(address);
      await request<void>(account, '/sessions', 'DELETE');
      for (const [id, item] of pending) if (item.account === account && item.type === 'request') pending.delete(id);
    },
    subscribe(listener: (event: ConnectEvent) => void | Promise<void>, settings: {
      address?: string; signal?: AbortSignal; lastEventId?: string; reconnectDelayMs?: number;
      onError?: (error: unknown) => void;
    } = {}): ConnectSubscription {
      const account = accountOrActive(settings.address);
      identity(account);
      const stream = followConnectEvents({
        ...settings, url: `${base}/events`, fetch: options.fetch, token: () => identity(account).token,
        onError: error => {
          if (error instanceof ConnectError && error.status === 401) identities.delete(account);
          settings.onError?.(error);
        },
        onEvent: async event => {
          if (!event.data || typeof event.data !== 'object' || typeof (event.data as { id?: unknown }).id !== 'string') {
            throw new ConnectError('The connection event is invalid.', -32603);
          }
          const data = event.data as DappRequest | ConnectProposal;
          if (event.event === 'request' || event.event === 'proposal') {
            const item = { account, data, type: event.event as 'request' | 'proposal', generation };
            pending.set(key(account, item.type, data.id), item);
            try {
              assertActive(account);
              if (!Number.isFinite(Date.parse(data.expires_at)) || Date.parse(data.expires_at) <= now()) {
                throw new ConnectError('The dApp request has expired.', 4001);
              }
              if (!Array.isArray(data.risk) || typeof data.origin !== 'string' || !data.origin ||
                !['verified', 'attested', 'unverified'].includes(data.origin_status)) {
                throw new ConnectError('The dApp request context is invalid.', -32602);
              }
              if (data.risk.includes('blocklisted')) throw new ConnectError('This dApp origin is blocked.', 4001);
              if (event.event === 'request') {
                const approval = toApprovalRequest(data as DappRequest);
                if (approval.account && approval.account !== account) throw new ConnectError('This account is not active.', 4001);
              } else {
                const proposal = data as ConnectProposal;
                if (proposal.chain_id !== 125 || !Array.isArray(proposal.chains) || !Array.isArray(proposal.methods) ||
                  !Array.isArray(proposal.events) || proposal.chains.length !== 1 || proposal.chains[0] !== 'eip155:125' ||
                  proposal.methods.some(method => !CONNECT_METHODS.some(allowed => allowed === method))) {
                  throw new ConnectError('Unsupported method or chain.', 4200);
                }
              }
            } catch (error) {
              if (!(error instanceof ConnectError)) throw error;
              await refuse(item, error);
              return;
            }
          } else if (event.event === 'expired') {
            const type = typeof (event.data as { topic?: unknown }).topic === 'string' ? 'request' : 'proposal';
            pending.delete(key(account, type, data.id));
          } else if (event.event === 'session_deleted') {
            const topic = (event.data as { topic: string }).topic;
            for (const [id, item] of pending) {
              if (item.account === account && item.type === 'request' && (item.data as DappRequest).topic === topic) pending.delete(id);
            }
          } else if (event.event !== 'session_updated') {
            return;
          }
          await listener({ id: event.id, account, type: event.event, data: event.data } as ConnectEvent);
        },
      });
      streams.add(stream);
      void stream.done.finally(() => streams.delete(stream)).catch(() => { });
      return stream;
    },
    async close(): Promise<void> {
      closed = true;
      generation++;
      active = null;
      const running = [...streams];
      for (const stream of running) stream.close();
      identities.clear();
      pending.clear();
      await Promise.allSettled(running.map(stream => stream.done));
    },
  };
}

export type ConnectClient = ReturnType<typeof createConnectClient>;
