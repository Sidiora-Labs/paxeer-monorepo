import { transportFailure } from '@/core/read-transport';
import { takeAnswer } from '@/core/wallet-sdk/embedded_sdk/embedded/send-receipt';
import { orderMined } from '@/core/wallet-sdk/embedded_sdk/embedded/order-review';
import { reviewBalances } from './review-balances';
import { boundedRead, maxAge } from './quote-refresh';
import {
  encodeAbiParameters,
  encodeFunctionData,
  decodeFunctionResult,
  decodeFunctionData,
  decodeErrorResult,
  decodeEventLog,
  erc20Abi,
  getAddress,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
  type Transaction,
  type TransactionReceipt,
} from 'viem';
import { permitRouterAbi } from './permit';
import { orderGas } from './order-wallet';
import { ReviewUnsupported, implementationSlot, freshProof, inspectTrade, reviewSlots, verifySlots } from './trade-inspection';
import { RECEIPT_LOOKUP_DEADLINE_MS } from './recovery';
import {
  CORE_DEPLOYMENT,
  CORE_TRADE_EXECUTION_ROLES,
} from '@/core/network/deployment';
import type {
  AccountScope,
  WalletSessionController,
} from '@/core/wallet-sdk/session';
import {
  EvidenceIntegrityError,
  executableQuote,
  simulationAllowed,
  raw,
  contextKey,
  encodeReviewedRouterCalldata,
  reviewedRouterAbi,
  quoteFingerprint,
  type TradeContext,
  type QuoteEnvelope,
  type OpticalSimulation,
  type TxAttempt,
  type ReceiptEvidence,
} from './domain';

export const tradeRouterAbi = reviewedRouterAbi;
const quoterAbi = parseAbi([
  'function quoteExactInput(address pool,uint256 amountIn,bool isBuy) view returns((uint256 amountOut,uint256 feeAmount,uint256 priceImpactBps))',
]);
const registryAbi = parseAbi([
  'function getPoolByToken(address token) view returns(address)',
  'function isRegisteredPool(address pool) view returns(bool)',
]);
const poolAbi = parseAbi([
  'function tokenAddress() view returns(address)',
  'function opticalAddress() view returns(address)',
]);
const swapAbi = parseAbi([
  'event Swap(bytes32 indexed poolId,address indexed sender,bool isBuy,uint256 amountIn,uint256 amountOut,uint256 fee,uint256 price,uint256 timestamp,uint256 blockNumber)',
]);
const opticalErrors = parseAbi([
  'error CooldownActive()',
  'error MaxWalletExceeded()',
  'error ProtectionActive()',
  'error CliffActive()',
  'error VestingExceeded()',
  'error OpticalQuoteUnsupported()',
  'error UnexecutableQuote()',
]);
export class OpticalRejection extends Error {
  constructor(
    readonly reason: string,
    readonly retryEligibility: string,
  ) {
    super(`${reason}; retry: ${retryEligibility}`);
    this.name = 'OpticalRejection';
  }
}
export function opticalRejection(error: unknown): unknown {
  let current: unknown = error;
  for (
    let index = 0;
    index < 8 && current && typeof current === 'object';
    index++
  ) {
    const record = current as { data?: unknown; cause?: unknown };
    const data =
      typeof record.data === 'string'
        ? record.data
        : record.data &&
            typeof record.data === 'object' &&
            'data' in record.data
          ? record.data.data
          : undefined;
    if (typeof data === 'string' && /^0x[0-9a-f]+$/i.test(data)) {
      try {
        const decoded = decodeErrorResult({
          abi: opticalErrors,
          data: data as Hex,
        });
        const retry: Record<string, string> = {
          CooldownActive: 'after cooldown',
          MaxWalletExceeded: 'reduce amount or recipient balance',
          ProtectionActive: 'after anti-snipe protection',
          CliffActive: 'after vesting cliff',
          VestingExceeded: 'within vested amount',
          OpticalQuoteUnsupported:
            'context-aware optical quote provider required',
          UnexecutableQuote: 'request a new quote',
        };
        return new OpticalRejection(
          decoded.errorName,
          retry[decoded.errorName],
        );
      } catch {}
    }
    current = record.cause;
  }
  return error;
}
export interface CodePin {
  address: Address;
  runtimeHash: Hash;
  implementation?: Address;
  implementationHash?: Hash;
}
export interface TradeDeployment {
  readonly callerPayment?: boolean;
  revision: string;
  router: Address;
  spender: Address;
  quoter: Address;
  registry: Address;
  emitter: Address;
  swapRecordWriter?: Address;
  usdl: Address;
  pins: readonly CodePin[];
}
export const productionTradeDeployment: TradeDeployment = {
  revision: CORE_DEPLOYMENT.manifestSha256,
  router: CORE_DEPLOYMENT.router,
  spender: CORE_DEPLOYMENT.launchpadPrecompile,
  quoter: CORE_DEPLOYMENT.quoter,
  registry: CORE_DEPLOYMENT.poolRegistry,
  emitter: CORE_DEPLOYMENT.eventEmitter,
  swapRecordWriter: CORE_DEPLOYMENT.launchpadPrecompile,
  usdl: CORE_DEPLOYMENT.usdl,
  pins: CORE_TRADE_EXECUTION_ROLES.map((role) => {
    const identity = CORE_DEPLOYMENT.roleIdentity[role];
    return {
      address: CORE_DEPLOYMENT[role],
      runtimeHash: identity.runtimeHash,
      ...('implementationAddress' in identity
        ? {
            implementation: identity.implementationAddress,
            implementationHash: identity.implementationHash,
          }
        : {}),
    };
  }),
};
export function swapRecordWriter(deployment: TradeDeployment): Address {
  return deployment.swapRecordWriter ?? deployment.emitter;
}
export { TradeExecutionProvider, useTradeExecutionDeployment, useRequiredTradeExecutionDeployment } from './deployment-context';
export interface TradeFeeAsset {
  address: Address;
  decimals: number;
}
export function tradeFeeAsset(isBuy: boolean, usdl: Address, token: Address, tokenDecimals: number): TradeFeeAsset {
  return { address: isBuy ? usdl : token, decimals: isBuy ? 6 : tokenDecimals };
}
export interface ActualFill {
  swap?: import('@/core/market/live-fill').SwapEvidence;
  inputRaw: bigint;
  outputRaw: bigint;
  feeRaw: bigint;
  feeAsset: TradeFeeAsset;
  blockHeight: bigint;
  isBuy: boolean;
  pool: Address;
  token: Address;
  tokenDecimals: number;
}
export { EvidenceIntegrityError } from './domain';
function same(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}
function alive(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}
export function transactionFingerprint(
  to: string,
  data: string,
  value = 0n,
): string {
  return keccak256(
    stringToHex(
      JSON.stringify([
        125,
        to.toLowerCase(),
        data.toLowerCase(),
        value.toString(),
      ]),
    ),
  );
}
type PoolInfo = Awaited<ReturnType<typeof inspectTrade>> & { inspectionExpires?: number };
type PoolRead = {
  expires: number;
  response?: Hex;
  info?: PoolInfo;
  pending?: { controller: AbortController; users: number; result: Promise<PoolInfo> };
};
const poolReads = new WeakMap<PublicClient, Map<string, PoolRead>>();
const activeContextReads = new Map<string, number>();
const allowanceReadsByClient = new WeakMap<
  PublicClient,
  Map<string, Promise<bigint>>
>();
export class ChainTradeProvider {
  // A review can prepare storage evidence, never the execution state.
  private preparedSlots?: { height: bigint; verified: Promise<boolean>; sampledAt?: number };
  private reviewingSlots?: Promise<bigint | undefined>;
  private readySlots?: ChainTradeProvider['preparedSlots'];
  prepareSlots(height: bigint, signal: AbortSignal, sampledAt?: number) {
    if (this.preparedSlots && this.preparedSlots.height > height) return;
    if (this.preparedSlots?.height === height) {
      this.preparedSlots.sampledAt = sampledAt;
      return;
    }
    const verified = boundedRead(signal, scope =>
      verifySlots(this.publicClient.scope({ signal: scope }), this.deployment, height)
    ).then(() => true, () => false);
    const proof = { height, verified, sampledAt };
    this.preparedSlots = proof;
    void verified.then(ok => {
      if (!ok || signal.aborted) {
        if (this.preparedSlots === proof) this.preparedSlots = undefined;
        return;
      }
      if (!this.readySlots || height >= this.readySlots.height) this.readySlots = proof;
    });
  }
  private intent?: { signal: AbortSignal; read: Promise<void> };
  warmIntent(signal: AbortSignal, reviewHead?: (signal: AbortSignal) => Promise<bigint> | undefined, tick = false) {
    if (signal.aborted || (this.intent && !this.intent.signal.aborted) ||
        (!tick && (freshProof(this.readySlots?.sampledAt) || freshProof(this.preparedSlots?.sampledAt)))) return;
    const read = boundedRead(signal, scope =>
      reviewHead?.(scope) ?? this.publicClient.scope({ signal: scope }).getBlockNumber({ cacheTime: 0 })
    ).then(height => {
      if (!signal.aborted) this.prepareSlots(height, signal, Date.now());
    }, () => {}).finally(() => {
      if (this.intent?.read === read) this.intent = undefined;
    });
    this.intent = { signal, read };
  }
  private readonly activeContextReads = activeContextReads;
  private readonly allowanceReads: Map<string, Promise<bigint>>;
  readonly fills = new Map<string, ActualFill>();
  private readonly simulations = new Map<
    string,
    {
      quote: QuoteEnvelope;
      minimum: bigint;
      gas: bigint;
      deadline: bigint;
      expiresAt: number;
    }
  >();
  constructor(
    readonly publicClient: PublicClient,
    readonly walletClient?: WalletClient,
    readonly deployment: TradeDeployment = productionTradeDeployment,
    readonly session?: WalletSessionController,
  ) {
    this.allowanceReads = allowanceReadsByClient.get(publicClient) ?? new Map();
    allowanceReadsByClient.set(publicClient, this.allowanceReads);
    for (const role of [
      deployment.router,
      deployment.quoter,
      deployment.registry,
      deployment.emitter,
    ])
      if (!deployment.pins.some((pin) => same(pin.address, role)))
        throw new Error('missing_deployment_code_pin');
  }
  async verify(blockNumber: bigint, signal?: AbortSignal) {
    return this.verifyWithClient(this.publicClient, blockNumber, signal);
  }
  private async verifyWithClient(
    client: PublicClient,
    blockNumber: bigint,
    signal?: AbortSignal,
  ) {
    alive(signal);
    if ((await client.getChainId()) !== 125)
      throw new EvidenceIntegrityError('wrong_chain');
    await this.verifyPins(client, blockNumber);
    alive(signal);
  }
  private async verifyPins(client: PublicClient, blockNumber: bigint) {
    await Promise.all(this.deployment.pins.map(async (pin) => {
      const [code, slot, impl] = await Promise.all([
        client.getCode({ address: pin.address, blockNumber }),
        pin.implementation && client.getStorageAt({
          address: pin.address,
          slot: implementationSlot,
          blockNumber,
        }),
        pin.implementation && client.getCode({ address: pin.implementation, blockNumber }),
      ]);
      if (!code || keccak256(code) !== pin.runtimeHash)
        throw new EvidenceIntegrityError('deployment_code_mismatch');
      if (pin.implementation) {
        if (!slot || !same(`0x${slot.slice(-40)}`, pin.implementation))
          throw new EvidenceIntegrityError('deployment_implementation_mismatch');
        if (!impl || keccak256(impl) !== pin.implementationHash)
          throw new EvidenceIntegrityError('deployment_implementation_code_mismatch');
      }
    }));
  }
  async inspectPool(pool: Address, signal?: AbortSignal) {
    alive(signal);
    const key = JSON.stringify([this.deployment, pool.toLowerCase()]);
    const cache = poolReads.get(this.publicClient) ?? new Map<string, PoolRead>();
    poolReads.set(this.publicClient, cache);
    const cached = cache.get(key);
    const entry: PoolRead = cached && cached.expires > Date.now()
      ? cached : { expires: Date.now() + 60_000 };
    if (entry.info) return entry.info;
    if (!entry.pending || entry.pending.controller.signal.aborted) {
      cache.set(key, entry);
      const controller = new AbortController();
      const result = boundedRead(controller.signal, scope =>
        inspectTrade(this.publicClient.scope({ signal: scope }), this.deployment, pool, undefined, entry)
      ).then(info => {
        controller.signal.throwIfAborted();
        if (Date.now() >= entry.expires) throw new Error('expired_pool_inspection');
        return entry.info = { ...info, inspectionExpires: entry.expires };
      }).catch(error => {
        // A network failure on the pinned slot leaves the constructor
        // response usable. Never retain evidence following a refusal.
        if (cache.get(key) === entry && !transportFailure(error)) cache.delete(key);
        throw error;
      }).finally(() => {
        if (entry.pending?.controller === controller) entry.pending = undefined;
      });
      entry.pending = { controller, result, users: 0 };
    }
    const pending = entry.pending;
    pending.users++;
    try {
      return await boundedRead(signal, () => pending.result);
    } finally {
      if (--pending.users === 0 && entry.pending === pending) {
        cache.delete(key);
        pending.controller.abort();
      }
    }
  }
  private route(context: TradeContext) {
    contextKey(context);
    if (
      context.manifestRevision !== this.deployment.revision ||
      !same(context.router, this.deployment.router)
    )
      throw new Error('route_deployment_mismatch');
    if (!same(context.sender, context.recipient))
      throw new Error('recipient_route_unavailable');
    if (context.opticalData !== '0x')
      throw new Error('optical_payload_route_unavailable');
  }
  private async contextRead<T>(
    context: TradeContext,
    read: () => Promise<T>,
  ): Promise<T> {
    contextKey(context);
    const owner = context.sender.toLowerCase(),
      active = this.activeContextReads.get(owner) ?? 0;
    if (active >= 2) throw new Error('context_read_capacity_exceeded');
    this.activeContextReads.set(owner, active + 1);
    try {
      return await read();
    } finally {
      const remaining = (this.activeContextReads.get(owner) ?? 1) - 1;
      if (remaining) this.activeContextReads.set(owner, remaining);
      else this.activeContextReads.delete(owner);
    }
  }
  private readonly presets = new Map<string, Promise<QuoteEnvelope | undefined>>();
  private readonly readyPresets = new Map<string, QuoteEnvelope>();
  takePreset(context: TradeContext) {
    const key = contextKey(context);
    const quote = this.readyPresets.get(key);
    if (!quote || Date.now() - quote.quotedAt >= maxAge || !executableQuote(quote, context, Date.now())) return;
    this.readyPresets.delete(key);
    this.presets.delete(key);
    return quote;
  }
  private presetSignal?: AbortSignal;
  warmPresets(contexts: TradeContext[], signal: AbortSignal, height?: bigint | Promise<bigint>) {
    if (signal.aborted || !contexts.length) return;
    if (this.presetSignal !== signal) {
      this.presetSignal = signal;
      this.presets.clear();
      this.readyPresets.clear();
      signal.addEventListener('abort', () => {
        if (this.presetSignal === signal) {
          this.presets.clear();
          this.readyPresets.clear();
        }
      }, { once: true });
    }
    const head = height === undefined
      ? boundedRead(signal, scope => this.publicClient.scope({ signal: scope }).getBlockNumber({ cacheTime: 0 }))
      : Promise.resolve(height);
    for (const context of contexts.slice(0, 4)) {
      const key = contextKey(context);
      const read = boundedRead(signal, scope =>
        this.readQuoteActual(context, scope, head, typeof height === 'bigint' ? height : undefined)
      ).catch(() => undefined);
      this.presets.set(key, read);
      void read.then(quote => {
        if (this.presets.get(key) !== read) return;
        if (quote && !signal.aborted) this.readyPresets.set(key, quote);
        else {
          this.presets.delete(key);
          this.readyPresets.delete(key);
        }
      });
    }
  }
  private reviewed?: { fingerprint: string; bps: number; deadline: bigint; info: PoolInfo };

  takeReview(quote: QuoteEnvelope, bps: number) {
    const review = this.reviewed;
    if (!review || review.bps !== bps || review.fingerprint !== quoteFingerprint(quote)) return;
    this.reviewed = undefined;
    return review;
  }

  private async reviewQuote(
    context: TradeContext, bps: number, signal: AbortSignal,
    reviewHead?: (signal: AbortSignal) => Promise<bigint> | undefined,
  ) {
    this.route(context);
    const client = this.publicClient.scope({ signal });
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 360);
    const balances = reviewHead?.(signal);
    const height = (balances ?? reviewSlots(client, this.deployment)).catch(() => undefined);
    const info = await inspectTrade(client, this.deployment, getAddress(context.pool), {
      context, reviewBps: bps,
      simulation: {
        to: this.deployment.router,
        data: encodeAbiParameters([{ type: 'uint256' }], [deadline]),
      },
      hasVerifiedSlots: async block => {
        if (await height !== block) return false;
        return !balances || this.readySlots?.height === block && this.readySlots.verified;
      },
    });
    alive(signal);
    const quote = this.quoteResult(context, info, {
      amountOut: info.output, feeAmount: info.fee, priceImpactBps: info.impact,
    }, info.blockNumber);
    if (info.actionGas > 0n && info.balance >= context.inputRaw &&
        (this.deployment.callerPayment || info.allowance >= context.inputRaw))
      this.reviewed = { fingerprint: quoteFingerprint(quote), bps, deadline, info };
    return quote;
  }

  async readQuote(
    context: TradeContext,
    signal?: AbortSignal,
    reviewHead?: (signal: AbortSignal) => Promise<bigint> | undefined,
    bps?: number,
  ): Promise<QuoteEnvelope> {
    if (bps !== undefined) {
      try {
        return await this.contextRead(context, () => boundedRead(signal, scope =>
          this.reviewQuote(context, bps, scope, reviewHead)));
      } catch (error) {
        if (!(error instanceof ReviewUnsupported)) throw opticalRejection(error);
      }
    }
    const key = contextKey(context);
    const preset = this.presets.get(key);
    if (preset) {
      this.readyPresets.delete(key);
      this.presets.delete(key);
      const quote = await boundedRead(signal, () => preset);
      alive(signal);
      if (quote && Date.now() - quote.quotedAt < maxAge && executableQuote(quote, context, Date.now())) return quote;
    }
    // A recent intent sample can pin the sender call. For a renewal,
    // read balances and height together alongside the sender call.
    const prepared = this.preparedSlots;
    const height = !reviewHead && prepared && freshProof(prepared.sampledAt) ? prepared.height : undefined;
    return this.contextRead(context, () => boundedRead(signal, scope =>
      this.readQuoteActual(context, scope, height === undefined ? reviewHead?.(scope) : Promise.resolve(height), height)
    ));
  }
  private async readQuoteActual(
    context: TradeContext,
    signal?: AbortSignal,
    head?: Promise<bigint>,
    blockNumber?: bigint,
  ): Promise<QuoteEnvelope> {
    this.route(context);
    if (raw(context.inputRaw) === 0n) throw new Error('zero_quote_input');
    alive(signal);
    const pool = getAddress(context.pool);
    const client = signal ? this.publicClient.scope({ signal }) : this.publicClient;
    // Keep msg.sender intact. Sample the head concurrently for freshness
    // checks. Only execution uses a pinned, single-block snapshot.
    const sample = head ?? client.getBlockNumber({ cacheTime: 0 });
    const [info, result, blockHeight] = await Promise.all([
      this.inspectPool(pool, signal),
      client.readContract({
        address: this.deployment.quoter,
        abi: quoterAbi,
        functionName: 'quoteExactInput',
        blockNumber,
        args: [pool, context.inputRaw, context.isBuy],
        account: getAddress(context.sender),
      }),
      sample,
    ]).catch(error => {
      alive(signal);
      throw opticalRejection(error);
    });
    alive(signal);
    return this.quoteResult(context, info, result, blockHeight);
  }
  private quoteResult(
    context: TradeContext, info: PoolInfo,
    result: { amountOut: bigint; feeAmount: bigint; priceImpactBps: bigint }, blockHeight: bigint,
  ) {
    if (
      !same(context.token, context.isBuy ? this.deployment.usdl : info.token) ||
      context.opticalRevision !== info.opticalRevision
    )
      throw new Error('quote_token_or_optical_mismatch');
    raw(result.amountOut);
    raw(result.feeAmount);
    raw(result.priceImpactBps);
    const now = Date.now();
    const impact = Number(result.priceImpactBps);
    if (!Number.isSafeInteger(impact)) throw new Error('impact_overflow');
    return {
      quoteId: keccak256(
        stringToHex(
          `${contextKey(context)}:${blockHeight}:${result.amountOut}:${now}`,
        ),
      ),
      context: { ...context },
      blockHeight,
      quotedAt: now,
      expiresAt: now + 30000,
      outputRaw: result.amountOut,
      feeComponents: [result.feeAmount],
      impactBps: impact,
    };
  }
  swapData(context: TradeContext, minimum: bigint, deadline: bigint): Hex {
    this.route(context);
    return encodeReviewedRouterCalldata(
      context,
      {
        chainId: 125,
        manifestRevision: this.deployment.revision,
        router: this.deployment.router,
        pool: context.pool,
        inputAsset: context.token,
        recipientMode: 'same_sender',
      },
      minimum,
      deadline,
    );
  }
  async checkOrder(
    context: TradeContext,
    minimum: bigint,
    deadline: bigint,
    signal?: AbortSignal,
    approval?: { to: Address; data: Hex } | 'preview',
    allowExisting = false,
    quoteHeight = 0n,
    next?: { to: Address; data: Hex },
  ) {
    const data = this.swapData(context, minimum, deadline);
    alive(signal);
    const client = signal ? this.publicClient.scope({ signal }) : this.publicClient;
    if (deadline <= BigInt(Math.floor(Date.now() / 1000)))
      throw new Error('expired_execution_deadline');
    const pool = getAddress(context.pool);
    // Never queue the sender simulation behind a head read. If a concurrent
    // review finishes first, it can prove slots only at the simulated height.
    const ready = this.readySlots;
    const candidate = ready && ready.height >= quoteHeight && freshProof(ready.sampledAt)
      ? ready : this.preparedSlots;
    // A preset or a second check may have no prepared proof. Start the
    // quote-height read alongside the sender call, without pinning latest
    // to an old quote. inspectTrade only accepts an exact height match.
    const slots: ChainTradeProvider['preparedSlots'] = candidate && candidate.height >= quoteHeight ? candidate :
      quoteHeight > 0n ? {
        height: quoteHeight,
        verified: verifySlots(client, this.deployment, quoteHeight).then(() => true, () => false),
      } : undefined;
    // The first press can outlive its head sample while the quote is still
    // executable. Join the balance review even if it finishes just after
    // simulation. With no review running, sample the slot alongside latest.
    const reviewing = !freshProof(slots?.sampledAt) && quoteHeight > 0n
      ? this.reviewingSlots ?? (candidate && reviewSlots(client, this.deployment).catch(() => undefined))
      : undefined;
    this.preparedSlots = this.readySlots = undefined;
    const info = await inspectTrade(client, this.deployment, pool, {
      context, slots, next,
      hasVerifiedSlots: async height => {
        const proof = this.preparedSlots?.height === height ? this.preparedSlots : this.readySlots;
        return proof?.height === height && height >= quoteHeight && freshProof(proof.sampledAt)
          ? proof.verified : height >= quoteHeight && await reviewing === height;
      },
      simulation: approval && approval !== 'preview' ? approval : { to: this.deployment.router, data },
    }).catch(error => {
      alive(signal);
      throw opticalRejection(error);
    });
    alive(signal);
    if (info.opticalRevision !== context.opticalRevision ||
        !same(context.token, context.isBuy ? this.deployment.usdl : info.token))
      throw new Error('optical_or_asset_revision_changed');
    if (info.output < minimum) throw new Error('minimum_output_changed');
    if (info.balance < context.inputRaw) throw new Error('insufficient_balance');
    if (!this.deployment.callerPayment && !allowExisting && approval !== 'preview' && (approval ? info.allowance >= context.inputRaw : info.allowance < context.inputRaw))
      throw new Error('verified_allowance_required');
    return info;
  }
  async simulate(
    context: TradeContext,
    quote: QuoteEnvelope,
    minimum: bigint,
    deadline: bigint,
    signal?: AbortSignal,
  ): Promise<OpticalSimulation> {
    return this.contextRead(context, () =>
      this.simulateActual(context, quote, minimum, deadline, signal),
    );
  }
  private async simulateActual(
    context: TradeContext,
    quote: QuoteEnvelope,
    minimum: bigint,
    deadline: bigint,
    signal?: AbortSignal,
    submitting = false,
  ): Promise<OpticalSimulation> {
    const reviewKey = contextKey(context);
    this.simulations.delete(reviewKey);
    if (!executableQuote(quote, context, Date.now()))
      throw new Error('stale_or_mismatched_quote');
    const info = await this.checkOrder(context, minimum, deadline, signal, submitting ? undefined : 'preview');
    const blockHeight = info.blockNumber;
    const now = Date.now();
    if (this.simulations.size >= 2)
      this.simulations.delete(this.simulations.keys().next().value!);
    this.simulations.set(reviewKey, {
      quote: Object.freeze({
        ...quote,
        context: Object.freeze({ ...quote.context }),
        feeComponents: Object.freeze([...quote.feeComponents]),
      }),
      minimum,
      gas: info.actionGas,
      deadline,
      expiresAt: Math.min(now + 10000, quote.expiresAt),
    });
    return {
      contextKey: contextKey(context),
      quoteFingerprint: quoteFingerprint(quote),
      blockHeight,
      simulatedAt: now,
      expiresAt: Math.min(now + 10000, quote.expiresAt),
      allowed: true,
      revision: context.opticalRevision,
      restrictions: info.restrictions,
    };
  }
  async readAllowance(context: TradeContext, blockNumber?: bigint) {
    this.route(context);
    const key = JSON.stringify([
      125,
      this.deployment.revision,
      context.sender.toLowerCase(),
      context.token.toLowerCase(),
      this.deployment.spender.toLowerCase(),
      blockNumber?.toString() ?? 'latest',
    ]);
    const pending = this.allowanceReads.get(key);
    if (pending) return pending;
    if (this.allowanceReads.size >= 200)
      throw new Error('allowance_read_capacity_exceeded');
    const read = this.publicClient
      .readContract({
        address: getAddress(context.token),
        abi: erc20Abi,
        functionName: 'allowance',
        args: [getAddress(context.sender), this.deployment.spender],
        blockNumber,
      })
      .then(raw);
    this.allowanceReads.set(key, read);
    try {
      return await read;
    } finally {
      if (this.allowanceReads.get(key) === read)
        this.allowanceReads.delete(key);
    }
  }
  reviewBalances(usdl: Address, token: Address, account: Address, signal: AbortSignal) {
    const review = reviewBalances(this.publicClient, this.deployment, usdl, token, account, signal).then(result => {
      signal.throwIfAborted();
      if (result.combined && (!this.preparedSlots || result.height >= this.preparedSlots.height)) {
        this.readySlots = this.preparedSlots = {
          height: result.height, verified: Promise.resolve(true), sampledAt: Date.now(),
        };
      }
      return result;
    });
    const slots = review.then(result => result.combined ? result.height : undefined, () => undefined);
    this.reviewingSlots = slots;
    void slots.then(() => {
      if (this.reviewingSlots === slots) this.reviewingSlots = undefined;
    });
    return review;
  }
  async readBalance(
    token: Address,
    account: Address,
    blockNumber?: bigint,
    signal?: AbortSignal,
  ) {
    alive(signal);
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(
      () => controller.abort(new Error('Balance RPC deadline exceeded')),
      15000,
    );
    try {
      const data = encodeFunctionData({
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [account],
      });
      const result = await this.publicClient.request(
        {
          method: 'eth_call',
          params: [
            { to: token, data },
            blockNumber === undefined
              ? 'latest'
              : `0x${blockNumber.toString(16)}`,
          ],
        },
        { signal: controller.signal, retryCount: 0, dedupe: false },
      );
      alive(controller.signal);
      return raw(
        decodeFunctionResult({
          abi: erc20Abi,
          functionName: 'balanceOf',
          data: result,
        }),
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }
  private async authorize(scope: AccountScope, context: TradeContext) {
    this.session?.assertCurrent(scope, true);
    alive(scope.signal);
    if (
      !this.walletClient ||
      scope.chainId !== 125 ||
      !same(scope.account, context.sender)
    )
      throw new Error('wallet_scope_mismatch');
    if (
      (await this.walletClient.getChainId()) !== 125 ||
      !(await this.walletClient.getAddresses()).some((a) =>
        same(a, scope.account),
      )
    )
      throw new Error('wallet_changed');
    this.session?.assertCurrent(scope, true);
  }
  async requiresZeroReset(context: TradeContext, target: bigint) {
    const allowance = await this.readAllowance(context);
    if (allowance === 0n) return false;
    try {
      await this.publicClient.simulateContract({
        address: getAddress(context.token),
        abi: erc20Abi,
        functionName: 'approve',
        args: [this.deployment.spender, target],
        account: getAddress(context.sender),
      });
      return false;
    } catch {
      await this.publicClient.simulateContract({
        address: getAddress(context.token),
        abi: erc20Abi,
        functionName: 'approve',
        args: [this.deployment.spender, 0n],
        account: getAddress(context.sender),
      });
      return true;
    }
  }
  async submitApproval(
    context: TradeContext,
    amount: bigint,
    scope: AccountScope,
  ) {
    this.route(context);
    raw(amount);
    await this.verify(await this.publicClient.getBlockNumber(), scope.signal);
    const simulation = await this.publicClient.simulateContract({
      address: getAddress(context.token),
      abi: erc20Abi,
      functionName: 'approve',
      args: [this.deployment.spender, amount],
      account: getAddress(context.sender),
    });
    await this.authorize(scope, context);
    return this.walletClient!.writeContract({
      ...simulation.request,
      chain: this.walletClient!.chain,
      account: scope.account,
    });
  }
  async submitSwap(
    context: TradeContext,
    minimum: bigint,
    deadline: bigint,
    scope: AccountScope,
    press?: { quote: QuoteEnvelope; assertCurrent: () => void },
  ) {
    // The journey simulates here so the same press never repeats the RPCs.
    // A standalone submission with an earlier preview must revalidate.
    if (press) {
      const proof = await this.contextRead(context, () =>
        this.simulateActual(context, press.quote, minimum, deadline, scope.signal, true),
      );
      if (!simulationAllowed(context, proof, press.quote))
        throw new Error('Simulation expired; review again');
      press.assertCurrent();
    }
    const reviewKey = contextKey(context),
      review = this.simulations.get(reviewKey);
    if (
      !review ||
      review.minimum !== minimum ||
      review.deadline !== deadline ||
      Date.now() >= review.expiresAt ||
      !executableQuote(review.quote, context, Date.now())
    )
      throw new Error('exact_context_simulation_required');
    const data = this.swapData(context, minimum, deadline);
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (deadline <= now || deadline > now + 600n)
      throw new Error('expired_execution_deadline');
    const execution = press ? review.gas : (await this.checkOrder(context, minimum, deadline, scope.signal)).actionGas;
    await this.authorize(scope, context);
    press?.assertCurrent();
    if (
      this.simulations.get(reviewKey) !== review ||
      Date.now() >= review.expiresAt ||
      !executableQuote(review.quote, context, Date.now())
    )
      throw new Error('simulation_or_quote_expired');
    this.simulations.delete(reviewKey);
    return this.walletClient!.sendTransaction({
      account: scope.account,
      chain: this.walletClient!.chain,
      to: this.deployment.router,
      data,
      value: 0n,
      gas: orderGas(data, execution),
    });
  }
  private async receiptRead<T>(
    signal: AbortSignal | undefined,
    read: (client: PublicClient, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    alive(signal);
    const controller = new AbortController();
    const cancel = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(
      () =>
        controller.abort(
          new Error('Receipt lookup timed out; outcome remains unknown'),
        ),
      RECEIPT_LOOKUP_DEADLINE_MS,
    );
    try {
      const result = await read(
        this.publicClient.scope({ signal: controller.signal }),
        controller.signal,
      );
      controller.signal.throwIfAborted();
      return result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      controller.abort();
    }
  }
  // A smart wallet wraps the call. Verify the inner intent against canonical
  // Swap logs instead of treating the bundler as the trader.
  readonly atomicCalls = new Map<Hash, Hex>();
  // A live submission already knows the reviewed pool. Use it only to
  // schedule the proof. The mined transaction must independently match.
  readonly submittedPools = new Map<Hash, Address>();
  // The signed action is immutable by hash. Reuse the nonce lookup only
  // for live submissions, and still verify the canonical receipt and action.
  private readonly submissions = new Map<Hash, Transaction>();
  rememberSubmission(tx: Transaction) {
    if (!this.submittedPools.has(tx.hash)) return;
    if (this.submissions.size >= 200) this.submissions.delete(this.submissions.keys().next().value!);
    this.submissions.set(tx.hash, tx);
  }
  private readonly live = new Map<Hash, {
    context: TradeContext; data: Hex; minimum: bigint; token: Address; decimals: number;
  }>();

  rememberOrder(hash: Hash, context: TradeContext, data: Hex, minimum: bigint, info: PoolInfo) {
    if (this.live.size >= 200) this.live.delete(this.live.keys().next().value!);
    this.live.set(hash, { context, data, minimum, token: info.token, decimals: info.decimals });
  }

  // Only a live, directly submitted order has an already checked route and
  // exact calldata. Recovery, replacements and wrapped calls use the full proof.
  private async firstReceipt(attempt: TxAttempt, client: PublicClient, signal: AbortSignal) {
    const hash = attempt.txHash as Hash;
    const order = this.live.get(hash)!;
    const { context, data, minimum, token, decimals } = order;
    const receipt = takeAnswer(hash) ?? await client.getTransactionReceipt({ hash }).catch(error => {
      if (error instanceof Error && /not found|could not be found/i.test(error.message)) return;
      throw error;
    });
    alive(signal);
    if (!receipt) return;
    if (attempt.chainId !== 125 || client.chain?.id !== 125 ||
        !same(receipt.transactionHash, hash) || !same(receipt.from, attempt.from) ||
        !same(context.sender, attempt.from) || !receipt.to || !same(receipt.to, this.deployment.router) ||
        transactionFingerprint(this.deployment.router, data) !== attempt.actionFingerprint ||
        attempt.action !== (context.isBuy ? 'buy' : 'sell') ||
        receipt.blockNumber == null || (receipt.status !== 'success' && receipt.status !== 'reverted'))
      throw new EvidenceIntegrityError('receipt_action_mismatch');
    if (receipt.status === 'success') {
      this.recordFill(attempt, receipt, getAddress(context.pool), context.inputRaw, minimum,
        context.isBuy, token, decimals);
    }
    this.live.delete(hash);
    // A sequencer receipt can precede commitment. Keep the nonce guard
    // until the canonical read observes the transaction in a block.
    if (receipt.blockHash) orderMined(125, hash);
    return { transactionHash: hash, status: receipt.status, blockNumber: receipt.blockNumber };
  }

  async readReceipt(
    attempt: TxAttempt,
    signal?: AbortSignal,
  ): Promise<ReceiptEvidence | undefined> {
    return this.receiptRead(signal, async (client, scope) => {
      if (this.live.has(attempt.txHash as Hash))
        return this.firstReceipt(attempt, client, scope);
      try {
        return await this.readReceiptWithClient(client, attempt, scope);
      } catch (error) {
        // A newly mined receipt and its block can become visible out of
        // order. Repeat the entire proof once before permanent quarantine.
        if (!(error instanceof EvidenceIntegrityError)) throw error;
        scope.throwIfAborted();
        return this.readReceiptWithClient(client, attempt, scope);
      }
    });
  }
  private async readReceiptWithClient(
    client: PublicClient,
    attempt: TxAttempt,
    signal: AbortSignal,
  ): Promise<ReceiptEvidence | undefined> {
    alive(signal);
    const hash = attempt.txHash as Hash;
    const [chainId, receipt] = await Promise.all([
      client.getChainId(),
      client.getTransactionReceipt({ hash }).catch((error) => {
        if (error instanceof Error && /not found|could not be found/i.test(error.message))
          return undefined;
        throw error;
      }),
    ]);
    if (attempt.chainId !== 125 || chainId !== 125)
      throw new EvidenceIntegrityError('receipt_chain_mismatch');
    alive(signal);
    if (!receipt) return undefined;
    const inner = attempt.innerCall ?? this.atomicCalls.get(hash);
    const expectedPool = receipt.status === 'success' && this.submittedPools.get(hash);
    const submitted = this.submissions.get(hash);
    this.submissions.delete(hash);
    const [canonical, tx, inspected] = await Promise.all([
      client.getBlock({ blockNumber: receipt.blockNumber }),
      inner
        ? { to: this.deployment.router, from: attempt.from, input: inner, value: 0n,
            hash, nonce: undefined }
        : submitted ?? client.getTransaction({ hash }),
      expectedPool
        ? inspectTrade(client, this.deployment, expectedPool, { blockNumber: receipt.blockNumber })
        : receipt.status === 'success' && this.verifyPins(client, receipt.blockNumber),
    ]);
    if (
      canonical.hash !== receipt.blockHash ||
      !same(receipt.transactionHash, attempt.txHash)
    )
      throw new EvidenceIntegrityError('receipt_canonical_conflict');
    const evidence: ReceiptEvidence = {
      transactionHash: receipt.transactionHash,
      status: receipt.status,
      blockNumber: receipt.blockNumber,
    };
    if (
      !tx.to ||
      !same(tx.hash, attempt.txHash) ||
      !same(tx.from, attempt.from) ||
      (attempt.nonce !== undefined && tx.nonce !== attempt.nonce) ||
      transactionFingerprint(tx.to, tx.input, tx.value) !==
        attempt.actionFingerprint
    )
      throw new EvidenceIntegrityError('receipt_action_mismatch');
    alive(signal);
    // A canonical revert also consumes the sender's nonce.
    orderMined(chainId, receipt.transactionHash);
    if (receipt.status === 'reverted') return evidence;
    if (attempt.action === 'approve') {
      let decoded;
      try {
        decoded = decodeFunctionData({ abi: erc20Abi, data: tx.input });
      } catch {
        throw new EvidenceIntegrityError('malformed_approval_calldata');
      }
      if (
        decoded.functionName !== 'approve' ||
        !same(decoded.args[0], this.deployment.spender) ||
        tx.value !== 0n
      )
        throw new EvidenceIntegrityError('approval_action_mismatch');
      const code = await client.getCode({
        address: tx.to,
        blockNumber: receipt.blockNumber,
      });
      if (!code || code === '0x')
        throw new EvidenceIntegrityError('approval_target_has_no_code');
      alive(signal);
      return evidence;
    }
    if (!same(tx.to, this.deployment.router))
      throw new EvidenceIntegrityError('swap_target_mismatch');
    let decoded;
    try {
      decoded = decodeFunctionData({ abi: [...tradeRouterAbi, permitRouterAbi[0]] as const, data: tx.input });
    } catch {
      throw new EvidenceIntegrityError('malformed_swap_calldata');
    }
    const [pool, input, minimum] = decoded.args;
    if (
      (attempt.action === 'buy' && decoded.functionName !== 'buy') ||
      (attempt.action === 'sell' && decoded.functionName !== 'sell' && decoded.functionName !== 'sellWithPermit') ||
      !['buy', 'sell'].includes(attempt.action) ||
      tx.value !== 0n
    )
      throw new EvidenceIntegrityError('swap_expected_action_mismatch');
    if (expectedPool && !same(expectedPool, pool))
      throw new EvidenceIntegrityError('receipt_action_mismatch');
    const [registered, token] = inspected ? [true, inspected.token] : await Promise.all([
      client.readContract({
        address: this.deployment.registry,
        abi: registryAbi,
        functionName: 'isRegisteredPool',
        args: [pool],
        blockNumber: receipt.blockNumber,
      }),
      client.readContract({
        address: pool,
        abi: poolAbi,
        functionName: 'tokenAddress',
        blockNumber: receipt.blockNumber,
      }),
    ]);
    if (!registered)
      throw new EvidenceIntegrityError('receipt_pool_unregistered');
    const tokenDecimals = inspected ? inspected.decimals : await client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'decimals',
      blockNumber: receipt.blockNumber,
    });
    if (
      !Number.isInteger(tokenDecimals) ||
      tokenDecimals < 0 ||
      tokenDecimals > 77
    )
      throw new EvidenceIntegrityError('receipt_asset_decimals_mismatch');
    const isBuy = decoded.functionName === 'buy';
    alive(signal);
    this.recordFill(attempt, receipt, pool, input, minimum, isBuy, token, tokenDecimals);
    return evidence;
  }
  private recordFill(
    attempt: TxAttempt, receipt: TransactionReceipt | NonNullable<ReturnType<typeof takeAnswer>>,
    pool: Address, input: bigint, minimum: bigint, isBuy: boolean, token: Address, tokenDecimals: number,
  ) {
    const poolId = `0x${pool.slice(2).toLowerCase().padStart(64, '0')}`;
    const swapTopic = keccak256(
      stringToHex(
        'Swap(bytes32,address,bool,uint256,uint256,uint256,uint256,uint256,uint256)',
      ),
    );
    const swapLogs = receipt.logs.filter(
      (log) =>
        same(log.address, swapRecordWriter(this.deployment)) &&
        log.topics[0]?.toLowerCase() === swapTopic,
    );
    if (swapLogs.length !== 1)
      throw new EvidenceIntegrityError('swap_evidence_missing_or_duplicate');
    if (
      swapLogs.some(
        (log) =>
          log.removed ||
          !log.transactionHash ||
          !same(log.transactionHash, attempt.txHash) ||
          log.blockHash !== receipt.blockHash ||
          log.blockNumber !== receipt.blockNumber,
      )
    )
      throw new EvidenceIntegrityError('swap_log_provenance_mismatch');
    let fill;
    try {
      fill = decodeEventLog({
        abi: swapAbi,
        data: swapLogs[0].data,
        topics: swapLogs[0].topics,
      }).args;
    } catch {
      throw new EvidenceIntegrityError('malformed_canonical_swap_evidence');
    }
    if (fill.poolId !== poolId || !same(fill.sender, attempt.from))
      throw new EvidenceIntegrityError('swap_pool_or_sender_conflict');
    if (
      fill.isBuy !== isBuy ||
      fill.amountIn !== input ||
      fill.amountOut < minimum ||
      fill.blockNumber !== receipt.blockNumber
    )
      throw new EvidenceIntegrityError('swap_evidence_conflict');
    if (this.fills.size >= 200 && !this.fills.has(attempt.txHash.toLowerCase()))
      this.fills.delete(this.fills.keys().next().value!);
    this.fills.set(attempt.txHash.toLowerCase(), {
      swap: { blockHash: receipt.blockHash ?? '', transactionIndex: receipt.transactionIndex,
        emitter: swapLogs[0].address, logIndex: swapLogs[0].logIndex, timestamp: fill.timestamp, price: fill.price },
      inputRaw: fill.amountIn,
      outputRaw: fill.amountOut,
      feeRaw: fill.fee,
      feeAsset: tradeFeeAsset(isBuy, this.deployment.usdl, token, tokenDecimals),
      blockHeight: receipt.blockNumber,
      isBuy,
      pool,
      token,
      tokenDecimals,
    });
  }
  async replacement(original: TxAttempt, hash: Hash, signal?: AbortSignal) {
    return this.receiptRead(signal, async (client) => {
      if (original.chainId !== 125 || (await client.getChainId()) !== 125)
        throw new EvidenceIntegrityError('replacement_chain_mismatch');
      const tx = await client.getTransaction({ hash });
      const receipt = await client.getTransactionReceipt({ hash });
      const block = await client.getBlock({ blockNumber: receipt.blockNumber });
      if (
        receipt.status !== 'success' ||
        !same(tx.hash, hash) ||
        !same(receipt.transactionHash, hash) ||
        same(hash, original.txHash) ||
        block.hash !== receipt.blockHash ||
        original.nonce === undefined ||
        tx.nonce !== original.nonce ||
        !same(tx.from, original.from) ||
        !tx.to
      )
        throw new EvidenceIntegrityError('unverified_replacement');
      orderMined(original.chainId, receipt.transactionHash);
      return {
        hash,
        receipt,
        changed:
          transactionFingerprint(tx.to, tx.input, tx.value) !==
          original.actionFingerprint,
        cancelled: same(tx.to, tx.from) && tx.input === '0x' && tx.value === 0n,
      };
    });
  }
}
