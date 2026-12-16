import { randomBytes, randomUUID } from 'node:crypto';
import { MAX_SESSION_MS, SessionCaps } from './caps.js';
import { BrowserUnavailableError, type SessionMachine, type SessionMachineInput, type SessionMachineProvider } from './providers/index.js';
import { Tickets } from './tickets.js';

// Transport credentials stay outside session records and public responses.
const agentTokens = new WeakMap<SessionMachine, string>();

export function agentToken(machine: SessionMachine): string {
  let token = agentTokens.get(machine);
  if (!token) {
    token = randomBytes(32).toString('hex');
    agentTokens.set(machine, token);
  }
  return token;
}

export function setAgentToken(machine: SessionMachine, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token) || agentTokens.has(machine)) throw new BrowserUnavailableError();
  agentTokens.set(machine, token);
}

export function agentHeaders(machine: SessionMachine) {
  return { authorization: `Bearer ${agentToken(machine)}` };
}

export function agentFetch(machine: SessionMachine, request: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.origin !== new URL(machine.api_url).origin || url.username || url.password) {
      throw new BrowserUnavailableError();
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('authorization', agentHeaders(machine).authorization);
    return request(input, { ...init, headers, redirect: 'error', credentials: 'omit' });
  };
}

export interface BrowserSession {
  id: string;
  owner: string;
  url: string;
  origin: string;
  created: number;
  machine?: SessionMachine;
  ready: boolean;
  starting: boolean;
  ending?: Promise<void>;
  closeStream?: (reason: string) => void;
}

export class Sessions {
  readonly entries = new Map<string, BrowserSession>();
  private readonly pending = new Set<Promise<unknown>>();
  private closed = false;
  constructor(readonly provider: SessionMachineProvider, readonly caps: SessionCaps, readonly tickets: Tickets,
    private readonly onEnd: (session: string) => void = () => {}) {}
  create(owner: string, input: Omit<SessionMachineInput, 'session_id'>): Promise<BrowserSession> {
    if (this.closed || !this.provider.available) return Promise.reject(new BrowserUnavailableError());
    const created = this.caps.reserve(owner);
    const session: BrowserSession = { id: randomUUID(), owner: owner.toLowerCase(), url: input.url,
      origin: new URL(input.url).origin, created, ready: false, starting: true };
    this.entries.set(session.id, session);
    const operation = (async () => {
      try {
        session.machine = await this.provider.create({ ...input, session_id: session.id });
        await this.provider.start(session.machine);
        if (this.closed) throw new BrowserUnavailableError();
        session.ready = true;
        session.starting = false;
        return session;
      } catch (error) { session.starting = false; await this.end(session.id, 'start_failed'); throw error; }
    })();
    this.pending.add(operation);
    void operation.finally(() => this.pending.delete(operation)).catch(() => {});
    return operation;
  }
  get(id: string, owner: string) {
    const session = this.entries.get(id);
    return session?.ready && !session.ending && session.owner === owner.toLowerCase() ? session : undefined;
  }
  list(owner: string) {
    return [...this.entries.values()].filter(session => session.ready && !session.ending && session.owner === owner.toLowerCase())
      .map(session => ({ session_id: session.id, url: session.url, origin: session.origin,
        created_at: new Date(session.created).toISOString(), expires_at: new Date(session.created + MAX_SESSION_MS).toISOString() }));
  }
  async end(id: string, reason: string): Promise<void> {
    const session = this.entries.get(id);
    if (!session) return;
    if (session.ending) return session.ending;
    session.ready = false;
    this.tickets.revoke(id);
    session.ending = Promise.resolve().then(async () => {
      session.closeStream?.(reason);
      if (session.machine) {
        try { await this.provider.stop(session.machine); } catch { /* Destroy remains mandatory after a stop failure. */ }
        await this.provider.destroy(session.machine);
      }
      this.entries.delete(id);
      this.caps.release(session.owner);
      this.onEnd(id);
    });
    try { await session.ending; } catch (error) { session.ending = undefined; throw error; }
  }
  async sweep() {
    this.tickets.expire();
    await Promise.all([...this.entries.values()].filter(session => !session.starting && !session.ending)
      .map(async session => { const reason = session.ready ? this.caps.reason(session.owner) : 'cleanup_retry'; if (reason) await this.end(session.id, reason); }));
  }
  async close() {
    this.closed = true;
    await Promise.allSettled(this.pending);
    const results = await Promise.allSettled([...this.entries.keys()].map(id => this.end(id, 'service_stopped')));
    await this.provider.close?.();
    if (results.some(result => result.status === 'rejected')) throw new BrowserUnavailableError();
  }
}
