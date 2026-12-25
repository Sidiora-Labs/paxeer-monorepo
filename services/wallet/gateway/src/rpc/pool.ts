import {
  BaseError,
  createPublicClient,
  custom,
  defineChain,
  type Chain,
  type Hex,
  type PublicClient,
  parseTransaction,
  recoverTransactionAddress,
} from 'viem';
import { env } from '../env.js';
import { BROADCAST_GRACE_MS, transactionHash } from '../chain.js';

export type EndpointState = 'unknown' | 'healthy' | 'lagging' | 'down';

export interface EndpointStatus {
  url: string;
  state: EndpointState;
  head: bigint | null;
  latencyMs: number | null;
  lastError: string | null;
  checkedAt: number | null;
}

export class RpcUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RpcUnavailableError';
  }
}

export class RpcResponseError extends Error {
  readonly code: number;
  readonly data: unknown;
  /** Index of the configured member that answered with this error, when a pool request names one. */
  memberIndex: number | null = null;
  constructor(code: number, message: string, data: unknown) {
    super(message);
    this.name = 'RpcResponseError';
    this.code = code;
    this.data = data;
  }
}

/**
 * A node refused a read at the `pending` block tag with -32000. Nodes serve no
 * pending block until the sequencer builds one, so this is a definite refusal,
 * never a reason to fail over or retry.
 */
export class PendingReadRefusedError extends RpcResponseError {
  constructor(message: string, data: unknown) {
    super(-32000, message, data);
    this.name = 'PendingReadRefusedError';
  }
}

function isBusyNode(error: RpcResponseError): boolean {
  return !(error instanceof PendingReadRefusedError) &&
    (error.code === -32000 || error.code === -32005) &&
    !/revert|no block is open|nonce|funds/i.test(error.message) &&
    /\brate[ -]limit(?:ed|ing|s)?\b|\bserver busy\b/i.test(error.message);
}

// viem treats unknown errors as retryable. Its resource-unavailable code
// preserves the pool's two-round bound when it wraps an exhausted fee read.
class BusyNodesError extends RpcUnavailableError {
  readonly code = -32002;
}

/**
 * A node answered eth_sendRawTransaction with an error that leaves the
 * transaction's nonce free: the transaction is not in its pool. An answer that
 * the transaction or another one at that nonce is already pooled is not this.
 */
export class TransactionRejectedError extends RpcResponseError {
  constructor(code: number, message: string, data: unknown) {
    super(code, message, data);
    this.name = 'TransactionRejectedError';
  }
}

export class TransactionHeldError extends RpcResponseError {
  constructor(
    code: number,
    message: string,
    data: unknown,
    readonly hash: Hex,
    readonly nonce: number,
    readonly member: string
  ) {
    super(code, message, data);
    this.name = 'TransactionHeldError';
  }
}

/**
 * A broadcast was refused and every member reports a latest count at or below the nonce, or another
 * transaction at that nonce is pooled (replacement underpriced). With consumed=true, every member reports
 * a latest count past the nonce and no member knows our hash. The caller prepares again.
 */
export class NonceConflictError extends RpcResponseError {
  private readonly nonceConsumed: boolean;
  constructor(
    code: number,
    message: string,
    data: unknown,
    readonly member: number | null = null,
    readonly members = 0,
    consumed = false,
    readonly nonce: number | null = null
  ) {
    super(code, message, data);
    this.name = 'NonceConflictError';
    this.nonceConsumed = consumed;
  }

  get consumed(): boolean {
    return this.nonceConsumed;
  }
}

/**
 * A send lost its transport response, or a node answered nonce too low and no member knows our hash,
 * but latest counts disagree about whether the nonce was consumed, or a member could not answer the
 * count or hash lookup. Classification read failures also leave the outcome unknown: the caller
 * polls eth_getTransactionReceipt by this hash and never prepares again.
 */
export class BroadcastOutcomeUnknownError extends RpcResponseError {
  constructor(
    code: number,
    message: string,
    data: unknown,
    readonly hash: Hex,
    readonly nonce: number,
    readonly member: number | null,
    readonly members: number,
    readonly receiptUnavailable = false
  ) {
    super(code, message, data);
    this.name = 'BroadcastOutcomeUnknownError';
  }
}

/** The answer a route gives for a broadcast whose outcome is unknown: poll the receipt by hash, never prepare again. */
export function outcomeUnknownBody(err: BroadcastOutcomeUnknownError): Record<string, unknown> {
  return {
    error: 'outcome_unknown',
    tx_hash: err.hash,
    nonce: err.nonce,
    retry: 'poll_receipt',
    poll: 'eth_getTransactionReceipt',
    outcome_url: `/v1/wallet/send/${err.hash}`,
    must_not_resubmit: true,
    member: err.member,
    members: err.members,
  };
}

/** The answer a route gives for a broadcast held by the sequencer pending an earlier nonce. */
export function transactionHeldBody(err: TransactionHeldError): Record<string, unknown> {
  return {
    status: 'held',
    tx_hash: err.hash,
    nonce: err.nonce,
    retry: 'poll_receipt',
    poll: 'eth_getTransactionReceipt',
    outcome_url: `/v1/wallet/send/${err.hash}`,
    must_not_resubmit: true,
  };
}

const ALREADY_KNOWN = /already known|already in (?:the )?mempool|already exists/i;
const NONCE_TOO_LOW = /nonce too low/i;
const REPLACEMENT_UNDERPRICED = /replacement (?:transaction )?underpriced/i;
const NONCE_HELD = /transaction held at submitted awaiting nonce/i;
const SAME_NONCE = /same nonce already receipted or held/i;

/**
 * Whether any member knows a transaction and, when none does, the index of each member that could not
 * answer and still counts, out of `members` asked (the configured members in order, then the accepting
 * member when it is no longer configured).
 */
export interface TransactionLookup {
  known: boolean;
  unreachable: number[];
  members: number;
}

class RpcTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RpcTransportError';
  }
}

export class RpcTimeoutError extends RpcTransportError {
  constructor(timeoutMs: number) {
    super(`RPC deadline exceeded after ${timeoutMs}ms`);
    this.name = 'RpcTimeoutError';
  }
}

function responseByteLimit(method: string): number {
  switch (method) {
    case 'eth_chainId':
    case 'eth_blockNumber':
    case 'eth_getBalance':
    case 'eth_getStorageAt':
    case 'eth_getTransactionCount':
    case 'eth_gasPrice':
    case 'eth_maxPriorityFeePerGas':
    case 'eth_estimateGas':
    case 'eth_sendRawTransaction':
      return 64 * 1024;
    case 'eth_call':
    case 'eth_getCode':
    case 'eth_getLogs':
    case 'eth_getBlockByHash':
    case 'eth_getBlockByNumber':
    case 'eth_getTransactionReceipt':
    case 'pax_sequencerReceipt':
      return 8 * 1024 * 1024;
    default:
      return 1024 * 1024;
  }
}

async function readResponse(
  res: Response,
  limit: number,
  checkDeadline: () => void
): Promise<unknown> {
  if (!res.body) throw new RpcTransportError('non-JSON answer');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      checkDeadline();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new RpcTransportError(`response exceeds ${limit} byte limit`);
      chunks.push(value);
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks, bytes));
    const body: unknown = JSON.parse(text);
    checkDeadline();
    return body;
  } catch (err) {
    checkDeadline();
    if (err instanceof RpcTransportError) throw err;
    throw new RpcTransportError('non-JSON answer');
  } finally {
    reader.releaseLock();
  }
}

export interface RpcPoolOptions {
  urls: string[];
  sequencerUrl?: string;
  chainId: number;
  lagThresholdBlocks: number;
  timeoutMs: number;
  healthIntervalMs: number;
  afterBroadcastReads?: number;
  afterBroadcastPauseMs?: number;
  afterBroadcastTotalMs?: number;
  afterBroadcastNow?: () => number;
  afterBroadcastWait?: (ms: number) => Promise<void>;
  noBlockPauseMs?: number;
  noBlockWait?: (ms: number) => Promise<void>;
  noBlockLimitMs?: number;
}

export interface SequencerReceiptView {
  seq: Hex;
  height: Hex;
  index: Hex;
  timestamp: Hex;
  status: Hex;
  returnData: Hex;
  logs: { address: Hex; topics: Hex[]; data: Hex; logIndex: Hex }[];
  gasUsed: Hex;
  cumulativeGasUsed: Hex;
  effectiveGasPrice: Hex;
  feeDenom: string;
  feeAmount: Hex;
  sponsor: Hex;
  from: Hex;
  to: Hex;
  contractAddress: Hex;
  vmError: string;
  keyId: Hex;
  receipt: Hex;
}

export type SequencerReceiptResult = { txHash: Hex; nonce: Hex } & (
  | { rung: 'submitted' }
  | (SequencerReceiptView & { rung: 'receipted' })
  | (SequencerReceiptView & { rung: 'committed'; blockNumber: Hex; blockHash: Hex })
);

export interface BroadcastResult {
  hash: Hex;
  member: string | null;
  receipt?: SequencerReceiptResult | null;
}

export interface PreparedGas {
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export interface CallRequest {
  from: `0x${string}`;
  to?: `0x${string}`;
  data?: Hex;
  value?: bigint;
}

let requestId = 0;

export class RpcPool {
  private readonly endpoints: EndpointStatus[];
  private readonly opts: RpcPoolOptions;
  private readonly chain: Chain;
  private timer: NodeJS.Timeout | null = null;
  private client: PublicClient | null = null;
  /** When each member started failing a method, cleared by its next answer to that method. */
  private readonly failingSince = new Map<string, Map<string, number>>();

  constructor(opts: RpcPoolOptions) {
    if (opts.urls.length === 0) throw new Error('RpcPool needs at least one URL');
    this.opts = opts;
    this.endpoints = opts.urls.map((url) => ({
      url,
      state: 'unknown',
      head: null,
      latencyMs: null,
      lastError: null,
      checkedAt: null,
    }));
    this.chain = defineChain({
      id: opts.chainId,
      name: 'Paxeer',
      nativeCurrency: { name: 'Paxeer', symbol: 'PAX', decimals: 18 },
      rpcUrls: { default: { http: opts.urls } },
    });
  }

  status(): EndpointStatus[] {
    return this.endpoints.map((e) => ({ ...e }));
  }

  healthyCount(): number {
    return this.endpoints.filter((e) => e.state === 'healthy').length;
  }

  start(): void {
    if (this.timer) return;
    void this.checkHealth();
    this.timer = setInterval(() => void this.checkHealth(), this.opts.healthIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async checkHealth(): Promise<EndpointStatus[]> {
    await Promise.all(
      this.endpoints.map(async (ep) => {
        const started = performance.now();
        try {
          const [chainId, blockNumber] = await Promise.all([
            this.post(ep.url, 'eth_chainId', []),
            this.post(ep.url, 'eth_blockNumber', []),
          ]);
          if (BigInt(chainId as string) !== BigInt(this.opts.chainId)) {
            throw new Error(`RPC chain id does not match configured chain ${this.opts.chainId}`);
          }
          const head = BigInt(blockNumber as string);
          ep.head = head;
          ep.latencyMs = performance.now() - started;
          ep.lastError = null;
          ep.state = 'healthy';
        } catch (err) {
          ep.state = 'down';
          ep.head = null;
          ep.latencyMs = null;
          ep.lastError = err instanceof Error ? err.message : String(err);
        } finally {
          ep.checkedAt = Date.now();
        }
      })
    );
    const heads = this.endpoints.filter((e) => e.head !== null).map((e) => e.head as bigint);
    if (heads.length > 0) {
      const best = heads.reduce((a, b) => (a > b ? a : b));
      const lag = BigInt(this.opts.lagThresholdBlocks);
      for (const ep of this.endpoints) {
        if (ep.state === 'healthy' && ep.head !== null && best - ep.head > lag) {
          ep.state = 'lagging';
          ep.lastError = `head ${ep.head} trails best head ${best} by more than ${lag} blocks`;
        }
      }
    }
    return this.status();
  }

  private candidates(): EndpointStatus[] {
    const healthy = this.endpoints
      .filter((e) => e.state === 'healthy')
      .sort((a, b) => (a.latencyMs ?? 0) - (b.latencyMs ?? 0));
    const unknown = this.endpoints.filter((e) => e.state === 'unknown');
    return [...healthy, ...unknown];
  }

  async request<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
    return (await this.requestVia<T>(method, params)).result;
  }

  private redact(text: string): string {
    const replacements = this.endpoints.map((ep, index) => ({
      url: ep.url,
      name: `member ${index}`,
    }));
    if (this.opts.sequencerUrl)
      replacements.push({ url: this.opts.sequencerUrl, name: 'sequencer' });
    replacements.sort((a, b) => b.url.length - a.url.length);
    for (const { url, name } of replacements) text = text.split(url).join(name);
    return text;
  }

  simulationLogMessage(message: string): string {
    // An upstream can echo arbitrary URLs, credentials or transaction bytes.
    return this.redact(message)
      .replace(/\b(?:authorization|bearer|token|api[_-]?key|data|signature|rawTransaction)\b.*$/is, '[redacted]')
      .replace(/\S+/g, (word) =>
        /:\/\/|\.[a-z0-9]|:[a-f0-9:]|0x[\da-f]|[a-z0-9_-]{32}/i.test(word) ? '[redacted]' : word
      )
      .replace(/[\r\n]/g, ' ')
      .slice(0, 200);
  }

  /** request(), also naming the pool member that answered. */
  async requestVia<T = unknown>(
    method: string,
    params: unknown[] = []
  ): Promise<{ result: T; member: string }> {
    const order = this.candidates();
    if (order.length === 0) {
      throw new RpcUnavailableError('no healthy RPC endpoint: every endpoint is down or lagging');
    }
    // Only retry reads. In particular, never replay submissions or sequencer methods.
    const read = /^eth_(?:get\w+|call|estimateGas|gasPrice|maxPriorityFeePerGas|feeHistory|chainId|blockNumber)$/.test(method);
    const failures: string[] = [];
    let sawBusy = false;
    for (let round = 0; round < 2; round++) {
      // A transport failure or a health probe may have removed a candidate during the wait.
      for (const ep of round === 0 ? order : this.candidates()) {
        try {
          const result = (await this.post(ep.url, method, params)) as T;
          if (ep.state === 'unknown') ep.state = 'healthy';
          return { result, member: ep.url };
        } catch (err) {
          const index = this.endpoints.indexOf(ep);
          if (err instanceof RpcResponseError) {
            err.memberIndex = index;
            if (!read || !isBusyNode(err)) throw err;
            sawBusy = true;
            continue;
          }
          ep.state = 'down';
          ep.lastError = err instanceof Error ? err.message : String(err);
          failures.push(`member ${index} of ${this.endpoints.length}: ${this.redact(ep.lastError)}`);
        }
      }
      if (!sawBusy) {
        throw new RpcUnavailableError(`every RPC endpoint failed ${method}: ${failures.join('; ')}`);
      }
      if (round === 0) {
        await new Promise((resolve) => setTimeout(resolve, 250 + Math.floor(Math.random() * 251)));
      }
    }
    throw new BusyNodesError('RPC nodes are busy. Please try again.');
  }

  publicClient(): PublicClient {
    if (this.client) return this.client;
    this.client = createPublicClient({
      chain: this.chain,
      transport: custom({
        request: ({ method, params }: { method: string; params?: unknown }) =>
          this.request(method, (params as unknown[] | undefined) ?? []),
      }),
    }) as PublicClient;
    return this.client;
  }

  async getTransactionCount(
    address: `0x${string}`,
    blockTag: 'latest' = 'latest'
  ): Promise<number> {
    const hex = await this.request<string>('eth_getTransactionCount', [address, blockTag]);
    return Number(BigInt(hex));
  }

  async requestForReconciliation<T>(
    method: 'eth_getTransactionReceipt' | 'eth_getTransactionCount' | 'eth_sendRawTransaction',
    params: unknown[],
    timeoutMs: number
  ): Promise<T> {
    const endpoint =
      method === 'eth_getTransactionCount' ? this.candidates()[0]?.url : this.sequencerEndpoint();
    if (!endpoint) throw new RpcUnavailableError('no healthy RPC endpoint for send reconciliation');
    return (await this.post(
      endpoint,
      method,
      params,
      Math.min(timeoutMs, this.opts.timeoutMs)
    )) as T;
  }

  async sequencerTransactionCount(address: Hex): Promise<number> {
    const count = Number(
      BigInt(
        (await this.post(this.sequencerEndpoint(), 'eth_getTransactionCount', [
          address,
          'pending',
        ])) as string
      )
    );
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid sequencer nonce');
    return count;
  }

  async lookupSequencerTransaction(hash: Hex): Promise<TransactionLookup> {
    try {
      const receipt = await this.sequencerReceipt(hash);
      const known =
        receipt !== null ||
        (await this.post(this.sequencerEndpoint(), 'eth_getTransactionByHash', [hash])) !== null;
      return { known, unreachable: [], members: 1 };
    } catch {
      return { known: false, unreachable: [0], members: 1 };
    }
  }

  async minedTransactionAtNonce(address: Hex, nonce: number): Promise<Hex | null> {
    const member = this.sequencerEndpoint();
    const height = BigInt((await this.post(member, 'eth_blockNumber', [])) as string);
    const countAt = async (block: bigint): Promise<bigint> =>
      BigInt(
        (await this.post(member, 'eth_getTransactionCount', [
          address,
          `0x${block.toString(16)}`,
        ])) as string
      );
    if (height === 0n || (await countAt(height)) <= BigInt(nonce)) return null;
    let low = 1n;
    let high = height;
    while (low < high) {
      const mid = (low + high) / 2n;
      if ((await countAt(mid)) > BigInt(nonce)) high = mid;
      else low = mid + 1n;
    }
    const block = (await this.post(member, 'eth_getBlockByNumber', [
      `0x${low.toString(16)}`,
      true,
    ])) as {
      transactions: { hash: Hex; from: Hex; nonce: Hex }[];
    } | null;
    return (
      block?.transactions.find(
        (tx) =>
          tx.from.toLowerCase() === address.toLowerCase() && BigInt(tx.nonce) === BigInt(nonce)
      )?.hash ?? null
    );
  }

  async simulate(req: CallRequest): Promise<Hex> {
    return this.request<Hex>('eth_call', [callObject(req), 'latest']);
  }

  async prepareGas(
    req: CallRequest & { gas?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint }
  ): Promise<PreparedGas> {
    const pc = this.publicClient();
    const needFees = req.maxFeePerGas === undefined || req.maxPriorityFeePerGas === undefined;
    const [fees, gas] = await Promise.all([
      needFees
        ? pc.estimateFeesPerGas().catch((error: unknown) => {
            if (error instanceof BaseError) {
              const cause = error.walk((e) => e instanceof RpcUnavailableError);
              if (cause instanceof RpcUnavailableError) throw cause;
            }
            throw error;
          })
        : Promise.resolve(null),
      req.gas !== undefined
        ? Promise.resolve(req.gas)
        : this.request<string>('eth_estimateGas', [callObject(req)]).then(
            (g) => (BigInt(g) * 120n) / 100n
          ),
    ]);
    return {
      gas,
      maxFeePerGas: req.maxFeePerGas ?? fees!.maxFeePerGas,
      maxPriorityFeePerGas: req.maxPriorityFeePerGas ?? fees!.maxPriorityFeePerGas,
    };
  }

  /**
   * Ask every pool member and the node that accepted the broadcast for the transaction by hash. Known
   * anywhere is known. Otherwise not known needs an answer from every member that still counts and at
   * least one answer: a member that has failed transaction lookups for longer than the broadcast grace period
   * drops out, so a dead member holds a wallet's nonces for at most that long, and a member that failed
   * more recently is named as unreachable, so a partition is never read as not known.
   */
  async lookupTransaction(hash: Hex, member: string | null): Promise<TransactionLookup> {
    const urls = [
      ...new Set([...this.endpoints.map((ep) => ep.url), ...(member === null ? [] : [member])]),
    ];
    const answers = await Promise.allSettled(
      urls.map((url) => this.post(url, 'eth_getTransactionByHash', [hash]))
    );
    const known = answers.some((a) => a.status === 'fulfilled' && a.value !== null);
    const failed = urls.map((_, i) => i).filter((i) => answers[i]!.status === 'rejected');
    const now = Date.now();
    const unreachable = known
      ? []
      : failed.length === urls.length
        ? failed
        : failed.filter(
            (i) =>
              now - (this.failingSince.get(urls[i]!)?.get('eth_getTransactionByHash') ?? now) <=
              BROADCAST_GRACE_MS
          );
    return { known, unreachable, members: urls.length };
  }

  async latestCountsEverywhere(
    address: `0x${string}`,
    member: string | null,
    timeoutMs = this.opts.timeoutMs
  ): Promise<{
    counts: bigint[];
    unreachable: number[];
  }> {
    const urls = [
      ...new Set([...this.endpoints.map((ep) => ep.url), ...(member === null ? [] : [member])]),
    ];
    const answers = await Promise.allSettled(
      urls.map(async (url) =>
        BigInt(
          (await this.post(url, 'eth_getTransactionCount', [address, 'latest'], timeoutMs)) as string
        )
      )
    );
    const counts: bigint[] = [];
    const unreachable: number[] = [];
    answers.forEach((answer, i) => {
      if (answer.status === 'fulfilled') counts.push(answer.value);
      else unreachable.push(i);
    });
    return { counts, unreachable };
  }

  /** lookupTransaction() as a boolean; throws when no member knows it and some member did not answer. */
  async transactionKnown(hash: Hex, member: string | null): Promise<boolean> {
    const { known, unreachable, members } = await this.lookupTransaction(hash, member);
    if (!known && unreachable.length > 0) {
      throw new RpcUnavailableError(
        `eth_getTransactionByHash for ${hash} went unanswered by members ${unreachable.join(', ')} of ${members}`
      );
    }
    return known;
  }

  async sendRawTransaction(signed: Hex): Promise<Hex> {
    return (await this.sendRawTransactionVia(signed)).hash;
  }

  async sequencerReceipt(hash: Hex): Promise<SequencerReceiptResult | null> {
    return (await this.post(this.sequencerEndpoint(), 'pax_sequencerReceipt', [
      hash,
    ])) as SequencerReceiptResult | null;
  }

  async sequencerReceiptAfterBroadcast(hash: Hex): Promise<SequencerReceiptResult | null> {
    const endpoint = this.sequencerEndpoint();
    const reads = this.opts.afterBroadcastReads ?? 3;
    const pause = this.opts.afterBroadcastPauseMs ?? 250;
    const total = this.opts.afterBroadcastTotalMs ?? 1500;
    const now = this.opts.afterBroadcastNow ?? (() => performance.now());
    const wait =
      this.opts.afterBroadcastWait ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const started = now();
    for (let read = 1; ; read++) {
      const timeout =
        read === 1
          ? this.opts.timeoutMs
          : Math.max(1, Math.min(this.opts.timeoutMs, total - (now() - started)));
      try {
        return (await this.post(
          endpoint,
          'pax_sequencerReceipt',
          [hash],
          timeout
        )) as SequencerReceiptResult | null;
      } catch (error) {
        const retryable =
          error instanceof RpcTransportError ||
          (error instanceof RpcResponseError &&
            error.code === -32000 &&
            error.message === 'pax_sequencerReceipt served by sequencer');
        if (!retryable || read >= reads || now() - started + pause >= total) throw error;
        await wait(pause);
      }
    }
  }

  private sequencerEndpoint(): string {
    if (!this.opts.sequencerUrl)
      throw new RpcUnavailableError('SEQUENCER_RPC_URL is not configured');
    return this.opts.sequencerUrl;
  }

  /**
   * sendRawTransaction(), also naming the sequencer that accepted the transaction; an idempotent
   * answer returns the keccak of the signed bytes as the hash. A closed pending block is retried with the same signed
   * bytes before the answer is classified. Nonce too low is
   * success when our hash is known on any member. Otherwise, unanimous latest counts at or below our
   * nonce mean NonceConflictError; unanimous counts past it mean NonceConflictError with consumed=true.
   * Either requires complete count and hash answers; split counts, unreachable members or failed
   * classification reads mean BroadcastOutcomeUnknownError. Replacement underpriced is a
   * NonceConflictError; any other refusal is a TransactionRejectedError. A transport failure leaves
   * the broadcast outcome unknown and carries the signed hash and nonce for receipt polling.
   */
  async sendRawTransactionVia(signed: Hex): Promise<BroadcastResult> {
    const member = this.sequencerEndpoint();
    const hash = transactionHash(signed);
    try {
      const pause = this.opts.noBlockPauseMs ?? 500;
      const wait =
        this.opts.noBlockWait ??
        ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      const limit = this.opts.noBlockLimitMs ?? 6_000;
      const started = performance.now();
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const result = (await this.post(member, 'eth_sendRawTransaction', [signed])) as Hex;
          return this.acceptedBroadcast(signed, result, member);
        } catch (error) {
          if (
            error instanceof RpcResponseError &&
            /no block is open/i.test(error.message) &&
            attempt < 2 &&
            performance.now() - started + pause < limit
          ) {
            await wait(pause);
            if (performance.now() - started >= limit) throw error;
            continue;
          }
          throw error;
        }
      }
      throw new Error('broadcast did not return a result');
    } catch (err) {
      if (!(err instanceof RpcResponseError)) {
        const urls = [...new Set([...this.endpoints.map((ep) => ep.url), member])];
        throw new BroadcastOutcomeUnknownError(
          -32000,
          this.redact(err instanceof Error ? err.message : String(err)),
          undefined,
          hash,
          parseTransaction(signed).nonce ?? 0,
          urls.indexOf(member),
          urls.length
        );
      }
      const nonce = parseTransaction(signed).nonce ?? 0;
      if (NONCE_HELD.test(err.message)) {
        throw new TransactionHeldError(err.code, err.message, err.data, hash, nonce, member);
      }
      if (SAME_NONCE.test(err.message)) {
        let receipt: SequencerReceiptResult | null;
        try {
          receipt = await this.sequencerReceipt(hash);
        } catch {
          const urls = [...new Set([...this.endpoints.map((ep) => ep.url), member])];
          throw new BroadcastOutcomeUnknownError(
            err.code,
            err.message,
            err.data,
            hash,
            nonce,
            urls.indexOf(member),
            urls.length
          );
        }
        if (receipt?.rung === 'submitted')
          throw new TransactionHeldError(err.code, err.message, err.data, hash, nonce, member);
        if (receipt !== null) return { hash, member };
        throw new NonceConflictError(
          err.code,
          err.message,
          err.data,
          err.memberIndex,
          new Set([...this.endpoints.map((ep) => ep.url), member]).size,
          false,
          nonce
        );
      }
      if (ALREADY_KNOWN.test(err.message)) return { hash, member };
      const members = this.endpoints.length;
      if (NONCE_TOO_LOW.test(err.message)) {
        const nonce = parseTransaction(signed).nonce ?? 0;
        let lookup: TransactionLookup;
        let counts: bigint[];
        let unreachable: number[];
        try {
          lookup = await this.lookupTransaction(hash, member);
          if (lookup.known) return { hash, member };
          const from = await recoverTransactionAddress({
            serializedTransaction: signed as Parameters<
              typeof recoverTransactionAddress
            >[0]['serializedTransaction'],
          });
          ({ counts, unreachable } = await this.latestCountsEverywhere(from, member));
        } catch {
          const asked = new Set([...this.endpoints.map((ep) => ep.url), member]).size;
          throw new BroadcastOutcomeUnknownError(
            err.code,
            err.message,
            err.data,
            hash,
            nonce,
            err.memberIndex,
            asked
          );
        }
        if (counts.length > 0 && unreachable.length === 0 && lookup.unreachable.length === 0) {
          if (counts.every((latest) => latest <= BigInt(nonce))) {
            throw new NonceConflictError(
              err.code,
              err.message,
              err.data,
              err.memberIndex,
              lookup.members,
              false,
              nonce
            );
          }
          if (counts.every((latest) => latest > BigInt(nonce))) {
            throw new NonceConflictError(
              err.code,
              err.message,
              err.data,
              err.memberIndex,
              lookup.members,
              true,
              nonce
            );
          }
        }
        throw new BroadcastOutcomeUnknownError(
          err.code,
          err.message,
          err.data,
          hash,
          nonce,
          err.memberIndex,
          lookup.members
        );
      }
      if (REPLACEMENT_UNDERPRICED.test(err.message))
        throw new NonceConflictError(err.code, err.message, err.data, err.memberIndex, members);
      throw new TransactionRejectedError(err.code, err.message, err.data);
    }
  }

  private async acceptedBroadcast(
    signed: Hex,
    result: Hex,
    member: string
  ): Promise<BroadcastResult> {
    const hash = transactionHash(signed);
    const nonce = parseTransaction(signed).nonce ?? 0;
    const urls = [...new Set([...this.endpoints.map((ep) => ep.url), member])];
    if (result.toLowerCase() !== hash.toLowerCase())
      throw new BroadcastOutcomeUnknownError(
        -32000,
        'broadcast hash differs from signed transaction',
        undefined,
        hash,
        nonce,
        urls.indexOf(member),
        urls.length
      );
    let receipt: SequencerReceiptResult | null;
    try {
      receipt = await this.sequencerReceiptAfterBroadcast(hash);
    } catch (error) {
      throw new BroadcastOutcomeUnknownError(
        -32000,
        this.redact(error instanceof Error ? error.message : String(error)),
        undefined,
        hash,
        nonce,
        urls.indexOf(member),
        urls.length,
        true
      );
    }
    if (receipt?.rung === 'submitted')
      throw new TransactionHeldError(
        -32000,
        'sequencer: transaction held at submitted awaiting nonce',
        undefined,
        hash,
        nonce,
        member
      );
    const broadcast: BroadcastResult = { hash, member, receipt };
    return broadcast;
  }

  /** One request to one member, recording when the member started failing this method. */
  private async post(
    url: string,
    method: string,
    params: unknown[],
    timeoutMs = this.opts.timeoutMs
  ): Promise<unknown> {
    try {
      const result = await this.postOnce(url, method, params, timeoutMs);
      const failures = this.failingSince.get(url);
      failures?.delete(method);
      if (failures?.size === 0) this.failingSince.delete(url);
      return result;
    } catch (err) {
      let failures = this.failingSince.get(url);
      if (!failures) {
        failures = new Map<string, number>();
        this.failingSince.set(url, failures);
      }
      if (!failures.has(method)) failures.set(method, Date.now());
      throw err;
    }
  }

  private async postOnce(
    url: string,
    method: string,
    params: unknown[],
    timeoutMs = this.opts.timeoutMs
  ): Promise<unknown> {
    const controller = new AbortController();
    const deadline = performance.now() + timeoutMs;
    const checkDeadline = (): void => {
      if (controller.signal.aborted || performance.now() >= deadline) {
        throw new RpcTimeoutError(timeoutMs);
      }
    };
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params }),
          signal: controller.signal,
        });
      } catch (err) {
        checkDeadline();
        throw new RpcTransportError(err instanceof Error ? err.message : String(err));
      }
      checkDeadline();
      if (!res.ok) throw new RpcTransportError(`HTTP ${res.status}`);
      const decoded = await readResponse(res, responseByteLimit(method), checkDeadline);
      if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded)) {
        throw new RpcTransportError('answer carries neither result nor error');
      }
      const body = decoded as {
        result?: unknown;
        error?: { code: number; message: string; data?: unknown };
      };
      if (body.error) {
        if (body.error.code === -32000 && params.includes('pending')) {
          throw new PendingReadRefusedError(body.error.message, body.error.data);
        }
        throw new RpcResponseError(body.error.code, body.error.message, body.error.data);
      }
      if (!('result' in body))
        throw new RpcTransportError('answer carries neither result nor error');
      return body.result;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}

function callObject(req: CallRequest): Record<string, string> {
  const o: Record<string, string> = { from: req.from };
  if (req.to) o.to = req.to;
  if (req.data) o.data = req.data;
  if (req.value !== undefined) o.value = `0x${req.value.toString(16)}`;
  return o;
}

export function rpcPoolFromConfig(cfg: {
  RPC_URLS: string[];
  SEQUENCER_RPC_URL?: string;
  HYPERPAXEER_CHAIN_ID: number;
  RPC_LAG_THRESHOLD_BLOCKS: number;
  RPC_TIMEOUT_MS: number;
  RPC_HEALTH_INTERVAL_MS: number;
  SEQUENCER_RECEIPT_READS?: number;
  SEQUENCER_RECEIPT_PAUSE_MS?: number;
  SEQUENCER_RECEIPT_TOTAL_MS?: number;
}): RpcPool {
  return new RpcPool({
    urls: cfg.RPC_URLS,
    sequencerUrl: cfg.SEQUENCER_RPC_URL,
    chainId: cfg.HYPERPAXEER_CHAIN_ID,
    lagThresholdBlocks: cfg.RPC_LAG_THRESHOLD_BLOCKS,
    timeoutMs: cfg.RPC_TIMEOUT_MS,
    healthIntervalMs: cfg.RPC_HEALTH_INTERVAL_MS,
    afterBroadcastReads: cfg.SEQUENCER_RECEIPT_READS,
    afterBroadcastPauseMs: cfg.SEQUENCER_RECEIPT_PAUSE_MS,
    afterBroadcastTotalMs: cfg.SEQUENCER_RECEIPT_TOTAL_MS,
  });
}

let shared: RpcPool | null = null;

export function sharedRpcPool(): RpcPool {
  if (shared) return shared;
  shared = rpcPoolFromConfig(env);
  shared.start();
  return shared;
}
