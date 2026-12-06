import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { READ_UPSTREAM_BASE } from '@/lib/read-upstream';
import { boundedHistoryParams } from '@/lib/wallet-history';
import { AtomicJsonStore } from './atomic-json-store';
import { readBoundedUpstream } from './http';
import { guardPushStore, pushStore, type PushStore } from './push-store';
import { sendToSubscription, type PushPayload } from './push-service';

type Stream = 'transactions' | 'token-transfers';
interface Cursor {
  block: number;
  events: string[];
}
interface Transfer {
  id: string;
  hash: string;
  block: number;
  timestamp: number;
  direction: 'in' | 'out' | null;
}
interface Notice {
  id: string;
  hash: string;
  direction: 'in' | 'out';
  endpoints: string[];
}
interface StreamProgress {
  cursor: Cursor;
  boundary?: Cursor;
  next?: Record<string, string | number | boolean> | null;
}
interface CatchUp {
  since: number;
  native: StreamProgress;
  token: StreamProgress;
}
interface Account {
  native: Cursor;
  token: Cursor;
  pending: Notice[];
  catchUp?: CatchUp;
}
interface WatchState {
  version: 1;
  accounts: Record<string, Account>;
  after: string;
  claim?: { token: string; expiresAt: number };
}

const ADDRESS = /^0x[0-9a-f]{40}$/i;
const HASH = /^0x[0-9a-f]{64}$/i;
const EVENT = /^(native:0x[0-9a-f]{64}|token:0x[0-9a-f]{64}:\d+)$/;
const CLAIM_MS = 60_000;
const MAX_EVENTS = 2_000;
const DELIVERY_BATCH_SIZE = 4;

function* pendingRecipients(notices: Notice[]) {
  for (const notice of notices) {
    for (const endpoint of notice.endpoints) yield { notice, endpoint };
  }
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new TypeError('Transfer watch data is invalid');
  return input as Record<string, unknown>;
}

function integer(input: unknown): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0)
    throw new TypeError('Transfer watch number is invalid');
  return input;
}

function strings(input: unknown, valid: (value: string) => boolean): string[] {
  if (
    !Array.isArray(input) ||
    input.length > MAX_EVENTS ||
    input.some((value) => typeof value !== 'string' || !valid(value))
  )
    throw new TypeError('Transfer watch list is invalid');
  return input as string[];
}

function parseCursor(input: unknown): Cursor {
  const value = record(input);
  return { block: integer(value.block), events: strings(value.events, (id) => EVENT.test(id)) };
}

function pageParams(input: unknown): Record<string, string | number | boolean> {
  return Object.fromEntries(
    Object.entries(boundedHistoryParams(50, record(input))).sort(([a], [b]) => a.localeCompare(b))
  );
}

function parseProgress(input: unknown): StreamProgress {
  const value = record(input);
  return {
    cursor: parseCursor(value.cursor),
    boundary: value.boundary === undefined ? undefined : parseCursor(value.boundary),
    next: value.next === undefined || value.next === null ? value.next : pageParams(value.next),
  };
}

function parseState(input: unknown): WatchState {
  const value = record(input);
  if (
    value.version !== 1 ||
    typeof value.after !== 'string' ||
    (value.after !== '' && !ADDRESS.test(value.after))
  )
    throw new TypeError('Transfer watch state is invalid');
  const accounts = Object.fromEntries(
    Object.entries(record(value.accounts)).map(([address, raw]) => {
      if (!ADDRESS.test(address)) throw new TypeError('Transfer watch address is invalid');
      const account = record(raw);
      if (!Array.isArray(account.pending) || account.pending.length > MAX_EVENTS)
        throw new TypeError('Transfer watch queue is invalid');
      let catchUp: CatchUp | undefined;
      if (account.catchUp !== undefined) {
        const progress = record(account.catchUp);
        catchUp = {
          since: integer(progress.since),
          native: parseProgress(progress.native),
          token: parseProgress(progress.token),
        };
      }
      return [
        address,
        {
          native: parseCursor(account.native),
          token: parseCursor(account.token),
          catchUp,
          pending: account.pending.map((rawNotice): Notice => {
            const notice = record(rawNotice);
            if (
              typeof notice.id !== 'string' ||
              !EVENT.test(notice.id) ||
              typeof notice.hash !== 'string' ||
              !HASH.test(notice.hash) ||
              (notice.direction !== undefined &&
                notice.direction !== 'in' &&
                notice.direction !== 'out')
            )
              throw new TypeError('Transfer notice is invalid');
            return {
              id: notice.id,
              hash: notice.hash,
              direction: notice.direction ?? 'in',
              endpoints: strings(notice.endpoints, (endpoint) => endpoint.length <= 2048),
            };
          }),
        },
      ];
    })
  );
  let claim: WatchState['claim'];
  if (value.claim !== undefined) {
    const raw = record(value.claim);
    if (typeof raw.token !== 'string' || raw.token.length > 128)
      throw new TypeError('Transfer watch claim is invalid');
    claim = { token: raw.token, expiresAt: integer(raw.expiresAt) };
  }
  return { version: 1, accounts, after: value.after, claim };
}

function activity(input: unknown, stream: Stream, address: string): Transfer | null {
  const item = record(input);
  if (item.block_number === null) return null;
  const block = integer(item.block_number);
  if (block === 0) return null;
  const native = stream === 'transactions';
  const hash = native ? item.hash : item.transaction_hash;
  if (typeof hash !== 'string' || !HASH.test(hash)) throw new TypeError('Transfer hash is invalid');
  if (!native && (typeof item.block_hash !== 'string' || !HASH.test(item.block_hash)))
    throw new TypeError('Transfer block hash is invalid');
  const timestamp = typeof item.timestamp === 'string' ? Date.parse(item.timestamp) : NaN;
  if (!Number.isFinite(timestamp)) throw new TypeError('Transfer timestamp is invalid');
  const to = item.to === null ? null : record(item.to).hash;
  const from = record(item.from).hash;
  if (
    (to !== null && (typeof to !== 'string' || !ADDRESS.test(to))) ||
    typeof from !== 'string' ||
    !ADDRESS.test(from)
  )
    throw new TypeError('Transfer participant is invalid');
  const total = native ? undefined : item.total === null ? {} : record(item.total);
  const amount = native ? item.value : total?.value;
  const collectible =
    !native &&
    typeof total?.token_id === 'string' &&
    /^\d{1,100}$/.test(total.token_id) &&
    amount === undefined;
  if (!collectible && (typeof amount !== 'string' || !/^\d{1,100}$/.test(amount)))
    throw new TypeError('Transfer amount is invalid');
  const positive = typeof amount === 'string' && BigInt(amount) > 0n;
  const committedTransfer =
    typeof to === 'string' &&
    to.toLowerCase() !== from.toLowerCase() &&
    (positive || collectible) &&
    (!native || item.status === 'ok');
  return {
    id: native
      ? `native:${hash.toLowerCase()}`
      : `token:${hash.toLowerCase()}:${integer(item.log_index)}`,
    hash: hash.toLowerCase(),
    block,
    timestamp,
    direction: !committedTransfer
      ? null
      : (to as string).toLowerCase() === address
        ? 'in'
        : from.toLowerCase() === address
          ? 'out'
          : null,
  };
}

export interface TransferWatchOptions {
  dataDirectory?: string;
  store?: Pick<PushStore, 'getAllSubscriptions' | 'getSubscription'>;
  deliver?: typeof sendToSubscription;
  explorerBase?: string;
  maxWallets?: number;
  maxDeliveries?: number;
  maxPages?: number;
  budgetMs?: number;
}

export function createTransferWatcher(options: TransferWatchOptions = {}) {
  const store = options.store ?? pushStore;
  const deliver = options.deliver ?? sendToSubscription;
  const explorerBase = options.explorerBase ?? READ_UPSTREAM_BASE;
  const maxWallets = options.maxWallets ?? 20;
  const maxDeliveries = options.maxDeliveries ?? 100;
  const maxPages = options.maxPages ?? 20;
  const budgetMs = options.budgetMs ?? 10_000;
  for (const [value, maximum] of [
    [maxWallets, 100],
    [maxDeliveries, 500],
    [maxPages, 20],
    [budgetMs, 20_000],
  ]) {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
      throw new RangeError('Transfer watch limit is invalid');
  }
  const state = guardPushStore(
    new AtomicJsonStore<WatchState>({
      filePath: path.join(
        options.dataDirectory ?? process.env.PUSH_DATA_DIR ?? '/data/paxport/push',
        'transfer-watch.json'
      ),
      empty: () => ({ version: 1, accounts: {}, after: '' }),
      parse: parseState,
    })
  );

  async function collect(
    address: string,
    stream: Stream,
    previous: Cursor,
    saved: StreamProgress,
    subscribedAt: number,
    deadline: number
  ) {
    let progress = saved;
    const transfers: (Transfer & { direction: 'in' | 'out' })[] = [];
    const visited = new Set<string>();
    if (progress.next) visited.add(JSON.stringify(progress.next));
    let pages = 0;
    let timedOut = false;
    while (progress.next !== null && pages < maxPages && Date.now() < deadline) {
      const url = new URL(
        `${explorerBase.replace(/\/+$/, '')}/api/v2/addresses/${address}/${stream}`
      );
      for (const [key, value] of Object.entries(boundedHistoryParams(50, progress.next)))
        url.searchParams.set(key, String(value));
      const readPage = async () => {
        const response = await fetch(url, {
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          signal: AbortSignal.timeout(Math.max(1, Math.min(3_000, deadline - Date.now()))),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error('Transfer history is unavailable');
        }
        const { body } = await readBoundedUpstream(response, {
          maxBytes: 1_048_576,
          allowedContentTypes: new Set(['application/json']),
        });
        return record(JSON.parse(new TextDecoder().decode(body)));
      };
      let result: Record<string, unknown>;
      try {
        result = await readPage();
      } catch (error) {
        if (Date.now() < deadline) throw error;
        timedOut = true;
        break;
      }
      if (!Array.isArray(result.items) || result.items.length > 50)
        throw new TypeError('Transfer history page is invalid');
      const batch = result.items
        .map((item) => activity(item, stream, address))
        .filter((item): item is Transfer => item !== null);
      const next = result.next_page_params === null ? null : pageParams(result.next_page_params);
      if (next) {
        const identity = JSON.stringify(next);
        if (visited.has(identity)) throw new Error('Transfer history repeated a page');
        visited.add(identity);
      }
      const events = new Map(batch.map((item) => [item.id, item]));
      const fresh = [...events.values()].filter(
        (item) =>
          !progress.boundary ||
          item.block < progress.boundary.block ||
          (item.block === progress.boundary.block && !progress.boundary.events.includes(item.id))
      );
      if (next && progress.boundary && batch.length > 0 && fresh.length === 0)
        throw new Error('Transfer history did not advance');
      const block = Math.max(progress.cursor.block, ...fresh.map((item) => item.block));
      const ids = new Set(block === progress.cursor.block ? progress.cursor.events : []);
      for (const item of fresh) if (item.block === block) ids.add(item.id);
      let boundary = progress.boundary;
      if (fresh.length) {
        const lowest = Math.min(boundary?.block ?? Infinity, ...fresh.map((item) => item.block));
        const seen = new Set(lowest === boundary?.block ? boundary.events : []);
        for (const item of fresh) if (item.block === lowest) seen.add(item.id);
        if (seen.size > MAX_EVENTS) throw new Error('Transfer block exceeds the event limit');
        boundary = { block: lowest, events: [...seen] };
      }
      if (ids.size > MAX_EVENTS) throw new Error('Transfer block exceeds the event limit');
      transfers.push(
        ...fresh.filter(
          (item): item is Transfer & { direction: 'in' | 'out' } =>
            item.direction !== null &&
            item.timestamp >= subscribedAt &&
            (item.block > previous.block ||
              (item.block === previous.block && !previous.events.includes(item.id)))
        )
      );
      progress = {
        cursor: { block, events: [...ids] },
        boundary,
        next: batch.some((item) => item.block < previous.block || item.timestamp < subscribedAt)
          ? null
          : next,
      };
      pages++;
    }
    return { progress, transfers, pages, timedOut };
  }

  async function run() {
    const deadline = Date.now() + budgetMs;
    const token = randomUUID();
    const result = { wallets: 0, sent: 0, failed: 0, explorerFailures: 0, busy: false };
    let snapshot = await state.update((current) =>
      current.claim && current.claim.expiresAt > Date.now()
        ? current
        : { ...current, claim: { token, expiresAt: Date.now() + CLAIM_MS } }
    );
    if (snapshot.claim?.token !== token) return { ...result, busy: true };
    async function update(mutate: (current: WatchState) => WatchState) {
      snapshot = await state.update((current) => {
        if (current.claim?.token !== token || current.claim.expiresAt <= Date.now())
          throw new Error('Transfer watch claim lost');
        return mutate(current);
      });
    }
    try {
      const subscriptions = await store.getAllSubscriptions();
      const addresses = [
        ...new Set(subscriptions.map((sub) => sub.walletAddress.toLowerCase())),
      ].sort();
      const ordered = [
        ...addresses.filter((address) => address > snapshot.after),
        ...addresses.filter((address) => address <= snapshot.after),
      ].slice(0, maxWallets);
      let attempts = 0;
      for (const address of ordered) {
        if (Date.now() >= deadline || attempts >= maxDeliveries) break;
        result.wallets++;
        const subs = subscriptions.filter((sub) => sub.walletAddress.toLowerCase() === address);
        let account = snapshot.accounts[address];
        if (!account?.pending.length) {
          let native, tokenStream;
          const previous = account ?? {
            native: { block: 0, events: [] },
            token: { block: 0, events: [] },
            pending: [],
          };
          const catchUp = previous.catchUp ?? {
            since: Math.min(...subs.map((sub) => sub.createdAt)),
            native: { cursor: previous.native },
            token: { cursor: previous.token },
          };
          try {
            native = await collect(
              address,
              'transactions',
              previous.native,
              catchUp.native,
              catchUp.since,
              deadline
            );
            tokenStream = await collect(
              address,
              'token-transfers',
              previous.token,
              catchUp.token,
              catchUp.since,
              deadline
            );
          } catch {
            result.explorerFailures++;
            await update((current) => ({ ...current, after: address }));
            continue;
          }
          if (native.timedOut || tokenStream.timedOut) result.explorerFailures++;
          if (native.pages + tokenStream.pages === 0) {
            await update((current) => ({ ...current, after: address }));
            continue;
          }
          const complete = native.progress.next === null && tokenStream.progress.next === null;
          // Each chunk and its next page are published together; committed cursors wait for both streams.
          account = {
            native: complete ? native.progress.cursor : previous.native,
            token: complete ? tokenStream.progress.cursor : previous.token,
            catchUp: complete
              ? undefined
              : {
                  since: catchUp.since,
                  native: native.progress,
                  token: tokenStream.progress,
                },
            pending: [...native.transfers, ...tokenStream.transfers]
              .sort((a, b) => a.block - b.block || a.id.localeCompare(b.id))
              .map((item) => ({
                id: item.id,
                hash: item.hash,
                direction: item.direction,
                endpoints: subs
                  .filter((sub) => sub.createdAt <= item.timestamp)
                  .map((sub) => sub.endpoint),
              })),
          };
          await update((current) => ({
            ...current,
            accounts: { ...current.accounts, [address]: account },
          }));
        }
        const recipients = pendingRecipients(account.pending);
        while (Date.now() < deadline && attempts < maxDeliveries) {
          const batch: { notice: Notice; endpoint: string }[] = [];
          const size = Math.min(DELIVERY_BATCH_SIZE, maxDeliveries - attempts);
          while (batch.length < size) {
            const next = recipients.next();
            if (next.done) break;
            batch.push(next.value);
          }
          if (batch.length === 0) break;
          const subscriptionsByEndpoint = new Map(
            await Promise.all(
              [...new Set(batch.map(({ endpoint }) => endpoint))].map(
                async (endpoint) => [endpoint, await store.getSubscription(endpoint)] as const
              )
            )
          );
          if (Date.now() >= deadline) break;
          const reserved = new Map<string, Set<string>>();
          for (const { notice, endpoint } of batch) {
            const endpoints = reserved.get(notice.id) ?? new Set<string>();
            endpoints.add(endpoint);
            reserved.set(notice.id, endpoints);
          }
          // Reserve only the next concurrent batch before any send. Uncertain attempts are not replayed.
          await update((current) => ({
            ...current,
            accounts: {
              ...current.accounts,
              [address]: {
                ...current.accounts[address],
                pending: current.accounts[address].pending.map((item) => ({
                  ...item,
                  endpoints: item.endpoints.filter(
                    (endpoint) => !reserved.get(item.id)?.has(endpoint)
                  ),
                })),
              },
            },
          }));
          const retries = await Promise.all(
            batch.map(async ({ notice, endpoint }) => {
              const sub = subscriptionsByEndpoint.get(endpoint);
              if (!sub || sub.walletAddress.toLowerCase() !== address) return;
              if (Date.now() >= deadline) return { id: notice.id, endpoint };
              attempts++;
              const payload: PushPayload = {
                title: notice.direction === 'out' ? 'Transaction Sent' : 'Transaction Received',
                body:
                  notice.direction === 'out'
                    ? 'A committed transfer left this wallet.'
                    : 'You received a committed transfer.',
                category: notice.direction === 'out' ? 'tx_sent' : 'tx_received',
                tag: notice.id,
                url: `/wallet/?screen=tx-detail&hash=${encodeURIComponent(notice.hash)}`,
                actions: [{ action: 'view', title: 'View' }],
              };
              try {
                const outcome = await deliver(sub, payload, deadline);
                if (outcome.success) result.sent++;
                else {
                  result.failed++;
                  if (outcome.retryable && !outcome.uncertain) return { id: notice.id, endpoint };
                }
              } catch {
                result.failed++;
              }
            })
          );
          if (retries.some((retry) => retry !== undefined)) {
            await update((current) => ({
              ...current,
              accounts: {
                ...current.accounts,
                [address]: {
                  ...current.accounts[address],
                  pending: current.accounts[address].pending.map((item) => ({
                    ...item,
                    endpoints: [
                      ...item.endpoints,
                      ...retries.flatMap((retry) =>
                        retry?.id === item.id ? [retry.endpoint] : []
                      ),
                    ],
                  })),
                },
              },
            }));
          }
        }
        await update((current) => ({
          ...current,
          after: address,
          accounts: {
            ...current.accounts,
            [address]: {
              ...current.accounts[address],
              pending: current.accounts[address].pending.filter((item) => item.endpoints.length),
            },
          },
        }));
      }
      return result;
    } finally {
      await state.update((current) =>
        current.claim?.token === token ? { ...current, claim: undefined } : current
      );
    }
  }
  return { run };
}

export async function watchTransfers() {
  return createTransferWatcher().run();
}
