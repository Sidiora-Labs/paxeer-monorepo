import {
  createConnectClient,
  toApprovalRequest,
  ConnectError,
  CONNECT_METHODS,
  type ConnectClient,
  type ConnectClientOptions,
  type ConnectEvent as CoreConnectEvent,
  type ConnectIdentity as ConnectToken,
  type ConnectMethod,
  type ConnectProposal as CoreConnectProposal,
  type ConnectResponse as ConnectAnswer,
  type ConnectSession as CoreConnectSession,
  type DappApprovalRequest,
  type DappContext,
} from '@sidioralabs/paxeer-wallet-core/connect';
import { ethers } from 'ethers';
import type { ConfirmRequest, Hex, TypedDataPayload, WalletTransaction } from '@sidioralabs/paxeer-wallet';
import { approvalFacts } from '../approval/request';

export { CONNECT_METHODS };
export type {
  ConnectClient,
  ConnectClientOptions,
  ConnectEvent,
  ConnectIdentity as ConnectToken,
  ConnectResponse as ConnectAnswer,
  OriginStatus,
} from '@sidioralabs/paxeer-wallet-core/connect';

export type DappFacts = Pick<
  DappContext,
  'origin' | 'origin_status' | 'risk' | 'lookalike_of' | 'simulation'
>;
// Approval views do not need the broker's routing metadata.
export type DappProposal = Omit<CoreConnectProposal, 'pairing_id' | 'chains' | 'events' | 'peer'> &
  Partial<Pick<CoreConnectProposal, 'pairing_id' | 'chains' | 'events'>> & {
    peer: Omit<CoreConnectProposal['peer'], 'icons'> &
      Partial<Pick<CoreConnectProposal['peer'], 'icons'>>;
  };
export type DappRequest = Omit<DappApprovalRequest, 'topic'> &
  Partial<Pick<DappApprovalRequest, 'topic'>>;
export type ConnectSession = CoreConnectSession &
  Partial<Pick<DappContext, 'risk' | 'lookalike_of' | 'simulation'>>;
export type TokenConnectEvent =
  | { type: 'proposal'; data: DappProposal }
  | {
      [Kind in Exclude<CoreConnectEvent['type'], 'proposal'>]: Pick<
        Extract<CoreConnectEvent, { type: Kind }>,
        'type' | 'data'
      >;
    }[Exclude<CoreConnectEvent['type'], 'proposal'>];

// App integrations use explicit account tokens and the C11 response envelopes.
export interface TokenConnectClient {
  setActiveAccount(address: string | null): Promise<void>;
  authenticate(address: string): Promise<ConnectToken>;
  events(
    token: string,
    listener: (event: TokenConnectEvent) => void,
    signal: AbortSignal
  ): Promise<void>;
  pair(token: string, pairing: Pairing): Promise<{ pairing_id: string }>;
  approve(
    token: string,
    id: string,
    approval: { accounts: string[]; methods: readonly ConnectMethod[]; events: readonly string[] }
  ): Promise<{ session: ConnectSession }>;
  reject(token: string, id: string, reason?: string): Promise<void>;
  respond(token: string, id: string, response: ConnectAnswer): Promise<void>;
  sessions(token: string): Promise<{ sessions: ConnectSession[] }>;
  revoke(token: string, topic?: string): Promise<void>;
}
export interface ConnectAccount {
  id: string;
  address: string;
  name: string;
}
export type Pairing = Parameters<ConnectClient['pair']>[0];

const rejected = () => Object.assign(new Error('Request rejected.'), { code: 4001 });
const unsupported = () =>
  Object.assign(new Error('This method or chain is not supported.'), { code: 4200 });
const invalid = () => Object.assign(new Error('Invalid connection request.'), { code: -32602 });
const expiry = (value: string) => Date.parse(value);
const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function adaptConnectClient(client: ConnectClient | TokenConnectClient) {
  if ('signIn' in client) return client;
  const identities = new Map<string, ConnectToken>();
  const token = (address: string) => {
    const identity = identities.get(address.toLowerCase());
    if (!identity || expiry(identity.expires_at) <= Date.now()) throw rejected();
    return identity.token;
  };
  return {
    setActiveAccount: (address: string | null) => client.setActiveAccount(address),
    async signIn(address: string) {
      const identity = await client.authenticate(address);
      if (!sameAddress(identity.address, address) || !(expiry(identity.expires_at) > Date.now()))
        throw invalid();
      identities.set(address.toLowerCase(), identity);
      return identity;
    },
    subscribe(
      listener: (event: TokenConnectEvent) => void,
      settings: { address: string; signal: AbortSignal }
    ) {
      return { done: client.events(token(settings.address), listener, settings.signal) };
    },
    pair: (pairing: Pairing, address: string) => client.pair(token(address), pairing),
    async approve(
      id: string,
      approval: { methods: readonly ConnectMethod[]; events: readonly string[] },
      address: string
    ) {
      const result = await client.approve(token(address), id, {
        ...approval,
        accounts: [`eip155:125:${address}`],
      });
      return result.session;
    },
    reject: (id: string, reason: string | undefined, address: string) =>
      reason === undefined
        ? client.reject(token(address), id)
        : client.reject(token(address), id, reason),
    respond: (id: string, response: ConnectAnswer, address: string) =>
      client.respond(token(address), id, response),
    async sessions(address: string) {
      return (await client.sessions(token(address))).sessions;
    },
    revoke: (topic: string, address: string) => client.revoke(token(address), topic),
    revokeAll: (address: string) => client.revoke(token(address)),
  };
}

function abortable<T>(action: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(rejected());
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    void action().then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      }
    );
  });
}

// Account changes can resolve a pending refusal before the UI cancellation arrives.
async function refusal(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    if (!(error instanceof ConnectError) || ![404, 409].includes(error.status ?? 0)) throw error;
  }
}

export type ConnectPrompt =
  | { kind: 'proposal'; proposal: DappProposal; accounts: readonly ConnectAccount[] }
  | { kind: 'request'; request: DappRequest; account: ConnectAccount };
export interface ConnectApprovalPort {
  ask(prompt: ConnectPrompt, signal: AbortSignal): Promise<readonly string[] | boolean>;
  execute<T>(request: ConfirmRequest, action: () => Promise<T>): Promise<T>;
}
export interface ConnectWallet {
  accounts: readonly ConnectAccount[];
  activeAccount: ConnectAccount | null;
  status: string;
  chainId?: number | null;
  signMessage(message: string): Promise<Hex>;
  signTypedData(payload: TypedDataPayload): Promise<Hex>;
  sendTransaction(tx: WalletTransaction): Promise<Hex>;
}
export interface ConnectedAccount {
  account: ConnectAccount;
  sessions: readonly ConnectSession[];
  expiresAt: string;
}
export interface ConnectSnapshot {
  accounts: readonly ConnectedAccount[];
  error: boolean;
  connecting: boolean;
}
const EMPTY: ConnectSnapshot = { accounts: [], error: false, connecting: false };

function normalizedRequest(request: DappRequest, account: ConnectAccount): ConfirmRequest {
  if (
    !CONNECT_METHODS.includes(request.method as (typeof CONNECT_METHODS)[number]) ||
    request.chain_id !== 125
  )
    throw unsupported();
  if (!Array.isArray(request.params)) throw invalid();
  if (request.method === 'eth_sendTransaction') {
    const tx = request.params[0] as Record<string, unknown> | undefined;
    if (!tx || request.params.length !== 1 || typeof tx !== 'object') throw invalid();
    const allowed = [
      'from',
      'to',
      'value',
      'data',
      'chainId',
      'gas',
      'gasLimit',
      'maxFeePerGas',
      'maxPriorityFeePerGas',
      'nonce',
    ];
    if (Object.keys(tx).some((key) => !allowed.includes(key))) throw invalid();
    request = { ...request, params: [{ ...tx, chainId: tx.chainId ?? '0x7d' }] };
    if (!request.simulation) throw invalid();
  }
  if (['eth_sendTransaction', 'personal_sign', 'eth_signTypedData_v4'].includes(request.method)) {
    const facts = approvalFacts(request);
    if (!facts) throw invalid();
    if (!sameAddress(facts.account, account.address)) throw rejected();
    if (facts.kind === 'transaction' && facts.chainId !== 125) throw unsupported();
    if (facts.kind === 'message') ethers.toUtf8String(facts.bytes);
    if (facts.kind === 'typed-data') {
      const typed = facts.payload as TypedDataPayload;
      if (!typed || !typed.domain || !typed.types || !typed.message || !typed.primaryType)
        throw invalid();
      if (typed.domain.chainId !== undefined && BigInt(typed.domain.chainId as string) !== 125n)
        throw unsupported();
    }
  } else if (request.method === 'wallet_switchEthereumChain') {
    const chain = request.params[0] as { chainId?: unknown } | undefined;
    if (request.params.length !== 1 || chain?.chainId !== '0x7d') throw unsupported();
  } else if (request.params.length) throw invalid();
  return { method: request.method, params: request.params };
}

export function createConnectRuntime(options: {
  baseUrl: string;
  approval: ConnectApprovalPort;
  fetch?: typeof fetch;
  target?: EventTarget;
  createClient?: (options: ConnectClientOptions) => ConnectClient | TokenConnectClient;
}) {
  let wallet: ConnectWallet | null = null;
  let running = false;
  let generation = 0;
  let snapshot = EMPTY;
  const listeners = new Set<() => void>();
  const entries = new Map<
    string,
    {
      account: ConnectAccount;
      auth: ConnectToken;
      stream: AbortController;
      timer: ReturnType<typeof setTimeout>;
      sessions: ConnectSession[];
    }
  >();
  const pending = new Map<
    string,
    { accountId: string; topic?: string; controller: AbortController }
  >();
  const cancelRequests = (accountId: string, topic?: string) => {
    for (const request of pending.values())
      if (
        request.accountId === accountId &&
        request.topic !== undefined &&
        (topic === undefined || request.topic === topic)
      )
        request.controller.abort();
  };
  const answered = new Map<string, { until: number; deliver: () => Promise<void> }>();
  const deliveryTimers = new Set<ReturnType<typeof setTimeout>>();
  const pairings: Array<{ pairing: Pairing; accountId?: string }> = [];
  let drainingPairings = false;
  const authenticating = new Set<string>();
  const publish = (error = snapshot.error) => {
    snapshot = {
      accounts: [...entries.values()].map(({ account, auth, sessions }) => ({
        account,
        sessions,
        expiresAt: auth.expires_at,
      })),
      error,
      connecting: authenticating.size > 0,
    };
    listeners.forEach((listener) => listener());
  };
  const assertActive = (account: ConnectAccount, epoch = generation) => {
    if (
      !running ||
      epoch !== generation ||
      wallet?.status !== 'ready' ||
      wallet.activeAccount?.id !== account.id ||
      !sameAddress(wallet.activeAccount.address, account.address) ||
      !wallet.accounts.some(
        (entry) => entry.id === account.id && sameAddress(entry.address, account.address)
      ) ||
      (wallet.chainId != null && wallet.chainId !== 125)
    )
      throw rejected();
  };
  const client = adaptConnectClient(
    (options.createClient ?? createConnectClient)({
      baseUrl: options.baseUrl,
      fetch: options.fetch ?? globalThis.fetch,
      signIn: async ({ address, message }) => {
        const account = wallet?.activeAccount;
        if (!account || !sameAddress(account.address, address)) throw rejected();
        const epoch = generation;
        assertActive(account, epoch);
        const signature = await wallet!.signMessage(message);
        assertActive(account, epoch);
        return signature;
      },
    })
  );
  const selectAccount = () => {
    const address =
      running && wallet?.status === 'ready' && (wallet.chainId == null || wallet.chainId === 125)
        ? (wallet.activeAccount?.address ?? null)
        : null;
    void client.setActiveAccount(address).catch(() => publish(true));
  };
  const connectionError = (id: string, auth: ConnectToken, error: unknown) => {
    if (
      error instanceof ConnectError &&
      (error.status ?? error.code) === 401 &&
      entries.get(id)?.auth === auth
    )
      remove(id);
    publish(true);
  };
  const refreshSessions = async (id?: string) => {
    await Promise.all(
      [...entries]
        .filter(([key]) => !id || key === id)
        .map(async ([key, entry]) => {
          try {
            const result: ConnectSession[] = await client.sessions(entry.account.address);
            if (entries.get(key) === entry)
              entry.sessions = result.filter((session) => !session.risk?.includes('blocklisted'));
          } catch (error) {
            connectionError(key, entry.auth, error);
          }
        })
    );
    publish();
  };
  async function receive(account: ConnectAccount, event: TokenConnectEvent) {
    if (!running) return;
    if (event.type === 'expired') {
      if (event.data.id) pending.get(`${account.id}:${event.data.id}`)?.controller.abort();
      return;
    }
    if (event.type !== 'request' && event.type !== 'proposal') {
      if (event.type === 'session_deleted') cancelRequests(account.id, event.data.topic);
      await refreshSessions(account.id);
      return;
    }
    const data = event.data;
    const key = `${account.id}:${data.id}`;
    for (const [id, answer] of answered) if (answer.until <= Date.now()) answered.delete(id);
    if (pending.has(key)) return;
    const previousAnswer = answered.get(key);
    if (previousAnswer) {
      await previousAnswer.deliver();
      return;
    }
    const abort = new AbortController();
    pending.set(key, {
      accountId: account.id,
      topic: event.type === 'request' ? event.data.topic : undefined,
      controller: abort,
    });
    const epoch = generation;
    const timeout = setTimeout(
      () => abort.abort(),
      Math.max(0, expiry(data.expires_at) - Date.now())
    );
    let response: ConnectAnswer = { error: { code: 4001, message: 'Request rejected.' } };
    let approved = false;
    try {
      assertActive(account, epoch);
      if (!(expiry(data.expires_at) > Date.now()) || data.risk?.includes('blocklisted'))
        throw rejected();
      if (
        !['verified', 'attested', 'unverified'].includes(data.origin_status) ||
        !Array.isArray(data.risk)
      )
        throw invalid();
      const origin = new URL(data.origin);
      if (origin.protocol !== 'https:' || origin.username || origin.password) throw invalid();
      if (event.type === 'proposal') {
        if (
          event.data.chain_id !== 125 ||
          (event.data.chains !== undefined &&
            (event.data.chains.length !== 1 || event.data.chains[0] !== 'eip155:125')) ||
          !event.data.methods.length ||
          event.data.methods.some(
            (method) => !CONNECT_METHODS.includes(method as (typeof CONNECT_METHODS)[number])
          )
        )
          throw unsupported();
        const available = [account];
        const selection = await abortable(
          () =>
            options.approval.ask(
              { kind: 'proposal', proposal: event.data, accounts: available },
              abort.signal
            ),
          abort.signal
        );
        assertActive(account, epoch);
        if (
          abort.signal.aborted ||
          !Array.isArray(selection) ||
          selection.length !== 1 ||
          selection.some((id) => !available.some((entry) => entry.id === id))
        )
          throw rejected();
        approved = true;
      } else {
        const approvalRequest = toApprovalRequest(event.data);
        const request = normalizedRequest(approvalRequest, account);
        const answer = await abortable(
          () =>
            options.approval.ask(
              {
                kind: 'request',
                request: { ...approvalRequest, params: request.params as readonly unknown[] },
                account,
              },
              abort.signal
            ),
          abort.signal
        );
        assertActive(account, epoch);
        if (answer !== true || abort.signal.aborted) throw rejected();
        const result = await abortable(
          () =>
            options.approval.execute(request, async () => {
              assertActive(account, epoch);
              if (abort.signal.aborted) throw rejected();
              const facts = approvalFacts(request);
              if (facts?.kind === 'message')
                return wallet!.signMessage(ethers.toUtf8String(facts.bytes));
              if (facts?.kind === 'typed-data')
                return wallet!.signTypedData(facts.payload as TypedDataPayload);
              if (facts?.kind === 'transaction')
                return wallet!.sendTransaction({
                  to: (facts.to as Hex | undefined) ?? undefined,
                  value: facts.value,
                  data: facts.data as Hex,
                  chainId: 125,
                  gas: facts.gasLimit,
                  maxFeePerGas: facts.maxFeePerGas,
                  maxPriorityFeePerGas: facts.maxPriorityFeePerGas,
                  nonce: facts.nonce === undefined ? undefined : ethers.getNumber(facts.nonce),
                });
              if (request.method === 'eth_accounts') return [account.address];
              if (request.method === 'eth_chainId') return '0x7d';
              return null;
            }),
          abort.signal
        );
        assertActive(account, epoch);
        if (abort.signal.aborted) throw rejected();
        response = { result };
      }
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error && typeof error.code === 'number'
          ? error.code
          : 4001;
      response = {
        error: {
          code,
          message: code === 4200 ? 'This method or chain is not supported.' : 'Request rejected.',
        },
      };
    } finally {
      clearTimeout(timeout);
      pending.delete(key);
    }
    // Keep a replay from signing twice even if delivery of the answer fails.
    let delivered = false;
    let delivering = false;
    const deliver = async () => {
      if (delivered || delivering) return;
      delivering = true;
      const entry = entries.get(account.id);
      try {
        if (event.type === 'request') {
          const respond = () => client.respond(event.data.id, response, account.address);
          if ('error' in response) await refusal(respond);
          else await respond();
        } else if (approved) {
          await client.approve(
            event.data.id,
            { methods: event.data.methods as ConnectMethod[], events: event.data.events ?? [] },
            account.address
          );
          await refreshSessions(account.id);
        } else await refusal(() => client.reject(event.data.id, undefined, account.address));
        delivered = true;
      } catch (error) {
        if (entry) connectionError(account.id, entry.auth, error);
        else publish(true);
        const status = error instanceof ConnectError ? (error.status ?? error.code) : undefined;
        const retryable =
          status === undefined || status === 429 || (status >= 500 && status <= 599);
        if (running && retryable && expiry(data.expires_at) > Date.now()) {
          const timer = setTimeout(() => {
            deliveryTimers.delete(timer);
            if (running && expiry(data.expires_at) > Date.now()) void deliver();
          }, 1000);
          deliveryTimers.add(timer);
        }
      } finally {
        delivering = false;
      }
    };
    answered.set(key, { until: Math.max(expiry(data.expires_at), Date.now() + 300_000), deliver });
    await deliver();
  }
  function remove(id: string) {
    const entry = entries.get(id);
    if (!entry) return;
    entry.stream.abort();
    for (const request of pending.values())
      if (request.accountId === id) request.controller.abort();
    clearTimeout(entry.timer);
    entries.delete(id);
  }
  async function authenticate() {
    const account = wallet?.activeAccount;
    if (
      !running ||
      !account ||
      wallet?.status !== 'ready' ||
      (wallet.chainId != null && wallet.chainId !== 125) ||
      entries.has(account.id) ||
      authenticating.has(account.id)
    )
      return;
    const epoch = generation;
    authenticating.add(account.id);
    publish(false);
    try {
      const auth = await client.signIn(account.address);
      assertActive(account, epoch);
      if (!sameAddress(auth.address, account.address) || !(expiry(auth.expires_at) > Date.now()))
        throw invalid();
      const stream = new AbortController();
      const timer = setTimeout(
        () => {
          remove(account.id);
          publish();
          void authenticate();
        },
        Math.min(2_147_483_647, expiry(auth.expires_at) - Date.now())
      );
      entries.set(account.id, { account, auth, stream, timer, sessions: [] });
      void drainPairings();
      void client
        .subscribe(
          (event) => {
            void receive(account, event);
          },
          { address: account.address, signal: stream.signal }
        )
        .done.catch((error: unknown) => {
          if (!stream.signal.aborted) connectionError(account.id, auth, error);
        });
      await refreshSessions(account.id);
    } catch {
      if (running) publish(true);
    } finally {
      authenticating.delete(account.id);
      publish();
      if (running && epoch !== generation) void authenticate();
    }
  }
  const pair = async (pairing: Pairing) => {
    if (
      !/^wc:[^\s]+@2\?[^\s]+$/.test(pairing.uri) ||
      !['paste', 'scan', 'deeplink'].includes(pairing.source)
    )
      throw invalid();
    const account = wallet?.activeAccount;
    if (!account) throw rejected();
    assertActive(account);
    const entry = entries.get(account.id);
    if (!entry || expiry(entry.auth.expires_at) <= Date.now()) throw rejected();
    try {
      return await client.pair(pairing, account.address);
    } catch (error) {
      connectionError(account.id, entry.auth, error);
      throw error;
    }
  };
  const pairingEvent = (event: Event) => {
    const detail: unknown = (event as CustomEvent).detail;
    if (
      !detail ||
      typeof detail !== 'object' ||
      !('uri' in detail) ||
      !('source' in detail) ||
      typeof detail.uri !== 'string' ||
      typeof detail.source !== 'string'
    )
      return;
    if (
      !/^wc:[^\s]+@2\?[^\s]+$/.test(detail.uri) ||
      !['paste', 'scan', 'deeplink'].includes(detail.source) ||
      pairings.length >= 8
    ) {
      publish(true);
      return;
    }
    pairings.push({
      pairing: { uri: detail.uri, source: detail.source as Pairing['source'] },
      accountId: wallet?.activeAccount?.id,
    });
    void drainPairings();
  };
  async function drainPairings() {
    if (drainingPairings || !running || wallet?.status !== 'ready') return;
    const id = wallet.activeAccount?.id;
    if (!id || !entries.has(id)) return;
    drainingPairings = true;
    try {
      while (running && wallet?.status === 'ready' && wallet.activeAccount?.id === id) {
        const index = pairings.findIndex((entry) => !entry.accountId || entry.accountId === id);
        if (index === -1) break;
        const [entry] = pairings.splice(index, 1);
        try {
          await pair(entry.pairing);
        } catch {
          publish(true);
        }
      }
    } finally {
      drainingPairings = false;
    }
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    start() {
      if (running) return;
      running = true;
      selectAccount();
      options.target?.addEventListener('paxeer:pairing-uri', pairingEvent);
      void authenticate();
    },
    update(next: ConnectWallet) {
      if (
        wallet?.activeAccount?.id !== next.activeAccount?.id ||
        wallet?.activeAccount?.address !== next.activeAccount?.address ||
        wallet?.status !== next.status ||
        wallet?.chainId !== next.chainId
      ) {
        generation += 1;
        pending.forEach(({ controller }) => controller.abort());
      }
      wallet = next;
      selectAccount();
      for (const [id, entry] of entries)
        if (
          !next.accounts.some(
            (account) => account.id === id && sameAddress(account.address, entry.account.address)
          )
        )
          remove(id);
      publish();
      void authenticate();
      void drainPairings();
    },
    lock() {
      generation += 1;
      if (wallet) wallet = { ...wallet, status: 'locked' };
      selectAccount();
      pending.forEach(({ controller }) => controller.abort());
      pairings.length = 0;
    },
    stop() {
      running = false;
      deliveryTimers.forEach(clearTimeout);
      deliveryTimers.clear();
      selectAccount();
      generation += 1;
      options.target?.removeEventListener('paxeer:pairing-uri', pairingEvent);
      pending.forEach(({ controller }) => controller.abort());
      pairings.length = 0;
      for (const id of entries.keys()) remove(id);
      publish();
    },
    pair,
    async refreshSessions(id?: string) {
      if (!id || id === wallet?.activeAccount?.id) await authenticate();
      await refreshSessions(id);
    },
    token(accountId?: string): string | null {
      const id = accountId ?? wallet?.activeAccount?.id;
      const entry = id ? entries.get(id) : undefined;
      return entry && expiry(entry.auth.expires_at) > Date.now() ? entry.auth.token : null;
    },
    async revoke(accountId: string, topic?: string) {
      const entry = entries.get(accountId);
      if (!entry) throw rejected();
      // Withdraw consent before waiting for the broker to disconnect the session.
      cancelRequests(accountId, topic);
      try {
        if (topic === undefined) await client.revokeAll(entry.account.address);
        else await client.revoke(topic, entry.account.address);
        cancelRequests(accountId, topic);
      } catch (error) {
        connectionError(accountId, entry.auth, error);
        throw error;
      }
      await refreshSessions(accountId);
    },
    async revokeAll() {
      await Promise.all(
        [...entries].map(async ([id, entry]) => {
          cancelRequests(id);
          try {
            await client.revokeAll(entry.account.address);
            cancelRequests(id);
          } catch (error) {
            connectionError(id, entry.auth, error);
            throw error;
          }
        })
      );
      await refreshSessions();
    },
  };
}
export type ConnectRuntime = ReturnType<typeof createConnectRuntime>;
