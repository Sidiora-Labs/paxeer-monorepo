import { decodeRawEip1559, encodeUnsignedEip1559, keccak256, recoverEip1559Sender, verifySequencerReceipt, type Eip1559Transaction, type SequencerReceiptKey, type SequencerReceiptVerification } from "@sidioralabs/layerx-sdk";
import {
  MiddlewareError,
  ORDER_SECRET_BYTES,
  PAYMENT_REQUIRED_HEADER,
  PAYMENT_RESPONSE_HEADER,
  PAYMENT_SIGNATURE_HEADER,
  PaymentRpc,
  PaymentRpcError,
  X402_VERSION,
  decodePaymentRequiredHeader,
  decodeSettlementHeader,
  encodePaymentPayloadHeader,
  encodePaymentRequiredHeader,
  isWalletPayment,
  networkReceiptKeys,
  paymentCommitment,
  paymentExpiry,
  paymentPayer,
  verifyRpcPayment,
  walletPaymentReference,
  walletRecipient,
  type PaymentReceiptVerification,
  type PaymentRequired,
  type MiddlewareErrorCode,
  type PaymentRequirements,
  type PortableReceiptV2,
  type SettlementResponse,
} from "@sidioralabs/layerx-seller-middleware";

const MAXIMUM_GAS = 100_000n;
/** An offer is paid only while this much of its time is left, so that the payment lands before it ends. */
const EXPIRY_MARGIN_MS = 60_000;
const WORD = /^0x[0-9a-f]{64}$/u;

/** A wallet holding PAX. It signs what it is given and returns the raw signed transaction. */
export interface PaxWallet {
  readonly address: string;
  readonly signTransaction: (transaction: Eip1559Transaction) => Promise<string>;
}

export interface StoredWalletPayment {
  readonly rawTransaction: string;
  readonly orderSecret: string;
  /** The offer this payment was made for. The shop may change its offer; this payment stays with the one it was made for. */
  readonly paymentRequired: string;
}

/**
 * Keeps each payment before it is sent. `putIfAbsent` must be durable when it resolves and return
 * the payment that is kept for the key, so that one order is never paid twice.
 */
export interface WalletPaymentStore {
  readonly get: (idempotencyKey: string) => Promise<StoredWalletPayment | undefined>;
  readonly putIfAbsent: (idempotencyKey: string, payment: StoredWalletPayment) => Promise<StoredWalletPayment>;
  /** Drops the payment kept for the key, only if it is still this one. Called by `release` alone. */
  readonly remove: (idempotencyKey: string, payment: StoredWalletPayment) => Promise<void>;
}

export interface WalletBuyerConfig {
  readonly wallet: PaxWallet;
  readonly rpc: PaymentRpc;
  readonly network: string;
  /** The keys that may sign a receipt; without them the keys of the network that come with the kit. */
  readonly receiptKeys?: readonly SequencerReceiptKey[];
  readonly store: WalletPaymentStore;
  /** The most one payment may cost, in PAX base units. */
  readonly maximumAmount: bigint;
  /** The most the network fee of one payment may cost, in PAX base units. */
  readonly maximumFee: bigint;
  readonly maximumPolls?: number;
  readonly pollDelayMs?: number;
  readonly wait?: (delayMs: number) => Promise<void>;
  readonly now?: () => number;
  readonly fetch?: typeof globalThis.fetch;
}

export interface PreparedWalletPayment extends PortableReceiptV2 {
  readonly accepted: PaymentRequirements;
  readonly paymentHeader: string;
  readonly idempotencyKey: string;
  readonly verification: PaymentReceiptVerification;
  readonly txHash: string;
}

export type WalletPaymentPreparation =
  /** Paid. `offerChanged` means that the shop now offers other terms than the ones this payment was made for. */
  | { readonly kind: "ready"; readonly payment: PreparedWalletPayment; readonly offerChanged: boolean }
  /**
   * Kept and sent, with no signed receipt yet. Ask again with the same key; the same payment is used, never a second one.
   * `nonceUsed` means that a machine of the network has seen the wallet go past this payment. If another transaction
   * of the wallet took its place, `release` frees the key. `expired` means that the offer has run out; the payment is not
   * sent any more, because the shop would not open the order for it. It may never have been sent.
   */
  | { readonly kind: "pending"; readonly idempotencyKey: string; readonly txHash: string; readonly nonceUsed: boolean; readonly expired: boolean; readonly sendError?: unknown }
  /** The network signed a receipt that says the payment failed. The price was not paid. */
  | { readonly kind: "refused"; readonly idempotencyKey: string; readonly txHash: string };

export type WalletFetchResult =
  | { readonly kind: "not-payment-required"; readonly response: Response }
  | Exclude<WalletPaymentPreparation, { readonly kind: "ready" }>
  | {
    readonly kind: "paid";
    readonly response: Response;
    readonly payment: PreparedWalletPayment;
    readonly settlement: SettlementResponse;
  }
  /** Paid, and the shop did not hand out the order. Ask again with the same key; it shows the same payment. */
  | {
    readonly kind: "not-opened";
    readonly payment: PreparedWalletPayment;
    readonly offerChanged: boolean;
    readonly reason: MiddlewareErrorCode | "no-answer";
    readonly status?: number;
  };

export type WalletPaymentRelease =
  /** Another transaction of this wallet took the place of the payment. It can never arrive; the key may pay anew. */
  | { readonly kind: "released"; readonly idempotencyKey: string; readonly txHash: string }
  /** Nothing was changed: the payment has arrived or may still arrive. */
  | { readonly kind: "kept"; readonly idempotencyKey: string; readonly txHash: string };

/** Pays exact PAX offers with an ordinary transfer from the wallet that holds the money. */
export class WalletBuyer {
  readonly #config: WalletBuyerConfig & { readonly receiptKeys: readonly SequencerReceiptKey[] };
  readonly #address: string;
  readonly #chainId: bigint;
  #sending: Promise<unknown> = Promise.resolve();

  public constructor(config: WalletBuyerConfig) {
    const chainId = /^eip155:([1-9][0-9]{0,9})$/u.exec(config.network)?.[1];
    const receiptKeys = structuredClone(config.receiptKeys ?? networkReceiptKeys(config.network));
    if (chainId === undefined || !/^0x[0-9a-fA-F]{40}$/u.test(config.wallet.address)
      || config.maximumAmount <= 0n || config.maximumFee <= 0n || receiptKeys.length === 0) {
      throw new MiddlewareError("unsupported-payment");
    }
    this.#config = { ...config, receiptKeys };
    this.#address = config.wallet.address.toLowerCase();
    this.#chainId = BigInt(chainId);
  }

  public parseOffer(paymentRequiredHeader: string): { readonly required: PaymentRequired; readonly accepted: PaymentRequirements } {
    const offer = this.#readOffer(paymentRequiredHeader);
    if (BigInt(offer.accepted.amount) > this.#config.maximumAmount) throw new MiddlewareError("unsupported-payment");
    return offer;
  }

  #readOffer(paymentRequiredHeader: string): { readonly required: PaymentRequired; readonly accepted: PaymentRequirements } {
    const required = decodePaymentRequiredHeader(paymentRequiredHeader);
    const payer = this.#address.slice(2).padStart(64, "0");
    const accepted = required.accepts.find((offer) => offer.scheme === "exact" && offer.network === this.#config.network
      && isWalletPayment(offer) && paymentCommitment(offer.extra) === "receipted"
      && (paymentPayer(offer.extra) ?? payer) === payer);
    if (accepted === undefined) throw new MiddlewareError("unsupported-payment");
    return { required, accepted };
  }

  /** `requestedUrl` is the address the caller asked; an offer for anything else is not paid. */
  public async prepare(requestedUrl: string, paymentRequiredHeader: string, idempotencyKey: string): Promise<WalletPaymentPreparation> {
    if (idempotencyKey.length === 0 || idempotencyKey.length > 256) throw new MiddlewareError("invalid-payment-payload");
    const kept = await this.#config.store.get(idempotencyKey);
    const first = kept === undefined
      ? await this.#oneAtATime(() => this.#payOnce(requestedUrl, paymentRequiredHeader, idempotencyKey))
      : { payment: kept, sendError: undefined };
    const { payment } = first;
    let { sendError } = first;
    const { required, accepted } = this.#readOffer(payment.paymentRequired);
    if (!offeredHere(required.resource.url, requestedUrl)) throw new MiddlewareError("requirements-mismatch");
    const raw = this.#checkPayment(payment, required, accepted);
    const txHash = toHex(keccak256(raw));
    if (kept !== undefined && !this.#expired(accepted) && await this.#receipt(txHash) === undefined) {
      sendError = await this.#send(payment, accepted);
    }
    const polls = this.#config.maximumPolls ?? 30;
    for (let poll = 0; ; poll += 1) {
      const result = await this.#receipt(txHash);
      const signed = result === undefined ? undefined : await this.#signedReceipt(result, raw);
      if (result !== undefined && signed !== undefined) {
        // Only the signed receipt may say that the price was not paid; anything less could make the buyer pay twice.
        if (signed.receipt.resultCode !== 0) return { kind: "refused", idempotencyKey, txHash };
        const verified = await verifyRpcPayment(result, payment.rawTransaction,
          `0x${this.#address.slice(2).padStart(64, "0")}`, accepted, this.#config.receiptKeys);
        if (verified.kind === "verified") {
          return { kind: "ready", payment: this.#prepared(required, accepted, idempotencyKey, payment, verified),
            offerChanged: this.#changed(paymentRequiredHeader, required, accepted) };
        }
      }
      if (poll >= polls) break;
      await (this.#config.wait ?? wait)(this.#config.pollDelayMs ?? 500);
    }
    const nonceUsed = await this.#nonceUsed(raw);
    return { kind: "pending", idempotencyKey, txHash, nonceUsed, expired: this.#expired(accepted), ...(sendError === undefined ? {} : { sendError }) };
  }

  /**
   * Frees the key of a payment whose place in the wallet's order was taken by another transaction, for example one the
   * owner sent from a wallet app at the same moment. `takenBy` is that transaction's number. The key is freed only when
   * the network's signed receipt shows that this other transaction ran in that place; a silence never frees it.
   */
  public release(idempotencyKey: string, takenBy: string): Promise<WalletPaymentRelease> {
    return this.#oneAtATime(() => this.#releaseTaken(idempotencyKey, takenBy));
  }

  async #releaseTaken(idempotencyKey: string, takenBy: string): Promise<WalletPaymentRelease> {
    const { rpc, store } = this.#config;
    const payment = await store.get(idempotencyKey);
    if (payment === undefined || !WORD.test(takenBy)) throw new MiddlewareError("invalid-payment-payload");
    const { required, accepted } = this.#readOffer(payment.paymentRequired);
    const raw = this.#checkPayment(payment, required, accepted);
    const txHash = toHex(keccak256(raw));
    const kept = { kind: "kept", idempotencyKey, txHash } as const;
    const own = await rpc.receipt(txHash);
    if (takenBy === txHash || (own !== null && own["rung"] !== "submitted")) return kept;
    const [found, result] = [await rpc.call("eth_getTransactionByHash", [takenBy]), await rpc.receipt(takenBy)];
    const other = signedTransaction(found);
    if (other === undefined || result === null || toHex(keccak256(other)) !== takenBy) return kept;
    const signed = await this.#signedReceipt(result, other);
    if (signed === undefined || recoverEip1559Sender(other).toLowerCase() !== this.#address
      || toHex(signed.receipt.from) !== `0x${this.#address.slice(2).padStart(64, "0")}`
      || decodeRawEip1559(other).chainId !== this.#chainId
      || decodeRawEip1559(other).nonce !== decodeRawEip1559(raw).nonce
      || signed.receipt.fromSequence !== decodeRawEip1559(raw).nonce) return kept;
    await store.remove(idempotencyKey, payment);
    return { kind: "released", idempotencyKey, txHash };
  }

  public async fetch(input: RequestInfo | URL, init: RequestInit, idempotencyKey: string): Promise<WalletFetchResult> {
    const request = this.#config.fetch ?? globalThis.fetch;
    // The payment opens the order for whoever shows it, so neither request follows a redirect.
    // A body can be read only once, so the request is kept whole and each call sends a copy of it. Its headers hold the
    // form that the body gives itself; the caller's own headers beside it would leave that out.
    const asked = new Request(input instanceof Request ? input.clone() : input, init);
    const { body: _body, headers: _headers, ...options } = init;
    const initial = await request(asked.clone(), { ...options, redirect: "manual" });
    if (initial.status !== 402) return { kind: "not-payment-required", response: initial };
    const required = initial.headers.get(PAYMENT_REQUIRED_HEADER);
    await initial.body?.cancel();
    const preparation = await this.prepare(asked.url, required ?? "", idempotencyKey);
    if (preparation.kind !== "ready") return preparation;
    const headers = new Headers(asked.headers);
    headers.set(PAYMENT_SIGNATURE_HEADER, preparation.payment.paymentHeader);
    const { payment, offerChanged } = preparation;
    let response: Response;
    try {
      response = await request(asked, { ...options, headers, redirect: "manual" });
    } catch {
      return { kind: "not-opened", payment, offerChanged, reason: "no-answer" };
    }
    try {
      const settlement = this.captureSettlement(response.headers.get(PAYMENT_RESPONSE_HEADER), payment);
      return { kind: "paid", response, payment, settlement };
    } catch (error) {
      await response.body?.cancel();
      if (!(error instanceof MiddlewareError)) throw error;
      return { kind: "not-opened", payment, offerChanged, reason: error.code, status: response.status };
    }
  }

  /** Accepts the shop's answer only when it names the receipt this buyer has verified. */
  public captureSettlement(paymentResponseHeader: string | null, payment: PreparedWalletPayment): SettlementResponse {
    if (paymentResponseHeader === null) throw new MiddlewareError("verification-failure");
    const settlement = decodeSettlementHeader(paymentResponseHeader);
    if (!settlement.success) {
      throw new MiddlewareError(settlement.errorReason === "settlement_pending" ? "payment-pending" : "payment-refused");
    }
    const evidence = settlement.extensions?.["layerx"];
    const field = (name: string): unknown => typeof evidence === "object" && evidence !== null && !Array.isArray(evidence)
      ? (evidence as Readonly<Record<string, unknown>>)[name] : undefined;
    if (settlement.network !== payment.accepted.network || settlement.amount !== payment.accepted.amount
      || settlement.transaction !== payment.txHash || settlement.payer !== this.#address.slice(2).padStart(64, "0")
      || field("rawTransaction") !== payment.rawTransaction || field("signedReceipt") !== payment.signedReceipt
      || field("receiptDigest") !== payment.receiptDigest) throw new MiddlewareError("verification-failure");
    return settlement;
  }

  async #payOnce(requestedUrl: string, paymentRequired: string, idempotencyKey: string): Promise<{
    readonly payment: StoredWalletPayment; readonly sendError: unknown;
  }> {
    const { rpc, store, wallet, maximumFee } = this.#config;
    const kept = await store.get(idempotencyKey);
    if (kept !== undefined) return { payment: kept, sendError: undefined };
    if (paymentRequired === "") throw new MiddlewareError("invalid-payment-required");
    const { required, accepted } = this.parseOffer(paymentRequired);
    if (!offeredHere(required.resource.url, requestedUrl)) throw new MiddlewareError("requirements-mismatch");
    if (this.#expired(accepted)) throw new MiddlewareError("offer-expired");
    if (quantity(await rpc.call("eth_chainId", [])) !== this.#chainId) throw new MiddlewareError("unsupported-payment");
    const to = walletRecipient(accepted);
    const value = BigInt(accepted.amount);
    if (toHex(to) === this.#address) throw new MiddlewareError("unsupported-payment");
    // A contract may do anything with the money it is sent, so only a plain wallet address is paid.
    if (await rpc.call("eth_getCode", [toHex(to), "latest"]) !== "0x") throw new MiddlewareError("unsupported-payment");
    const orderSecret = crypto.getRandomValues(new Uint8Array(ORDER_SECRET_BYTES));
    const data = walletPaymentReference(accepted, required.resource.url, this.#address, orderSecret);
    const call = { from: this.#address, to: toHex(to), value: `0x${value.toString(16)}`, data: toHex(data) };
    const [gas, gasPrice, priority, nonce] = (await Promise.all([
      rpc.call("eth_estimateGas", [call]), rpc.call("eth_gasPrice", []),
      rpc.call("eth_maxPriorityFeePerGas", []), rpc.call("eth_getTransactionCount", [this.#address, "pending"]),
    ])).map(quantity) as [bigint, bigint, bigint, bigint];
    const gasLimit = gas + gas / 5n;
    const maxFeePerGas = gasPrice * 2n > priority ? gasPrice * 2n : priority;
    if (gasLimit > MAXIMUM_GAS || gasLimit * maxFeePerGas > maximumFee) throw new MiddlewareError("unsupported-payment");
    const payment = {
      rawTransaction: await wallet.signTransaction({ chainId: this.#chainId, nonce, maxPriorityFeePerGas: priority,
        maxFeePerGas, gasLimit, to, value, data, accessList: [] }),
      orderSecret: toHex(orderSecret),
      paymentRequired,
    };
    const signed = decodeRawEip1559(this.#checkPayment(payment, required, accepted));
    if (signed.nonce !== nonce || signed.gasLimit !== gasLimit || signed.maxFeePerGas !== maxFeePerGas) {
      throw new MiddlewareError("invalid-payment-payload");
    }
    // The owner may have taken their time to sign.
    if (this.#expired(accepted)) throw new MiddlewareError("offer-expired");
    const stored = await store.putIfAbsent(idempotencyKey, payment);
    // The store may hand back a payment that was kept first; it is sent only if it is for the page that was asked.
    const offer = this.#readOffer(stored.paymentRequired);
    if (!offeredHere(offer.required.resource.url, requestedUrl)) throw new MiddlewareError("requirements-mismatch");
    this.#checkPayment(stored, offer.required, offer.accepted);
    return { payment: stored, sendError: await this.#send(stored, offer.accepted) };
  }

  #expired(accepted: PaymentRequirements): boolean {
    const expiry = paymentExpiry(accepted.extra);
    return expiry === undefined || Number(expiry) * 1000 - (this.#config.now ?? Date.now)() < EXPIRY_MARGIN_MS;
  }

  #checkPayment(payment: StoredWalletPayment, required: PaymentRequired, accepted: PaymentRequirements): Uint8Array {
    if (!/^0x(?:[0-9a-f]{2}){1,1024}$/u.test(payment.rawTransaction) || !WORD.test(payment.orderSecret)) {
      throw new MiddlewareError("invalid-payment-payload");
    }
    const raw = fromHex(payment.rawTransaction);
    const transaction = decodeRawEip1559(raw);
    if (transaction.chainId !== this.#chainId || transaction.value !== BigInt(accepted.amount)
      || transaction.accessList.length !== 0
      || toHex(transaction.to) !== toHex(walletRecipient(accepted))
      || toHex(transaction.data) !== toHex(walletPaymentReference(accepted, required.resource.url, this.#address, fromHex(payment.orderSecret)))
      || recoverEip1559Sender(raw).toLowerCase() !== this.#address) throw new MiddlewareError("requirements-mismatch");
    return raw;
  }

  #prepared(required: PaymentRequired, accepted: PaymentRequirements, idempotencyKey: string, stored: StoredWalletPayment,
    verified: PortableReceiptV2 & { readonly verification: PaymentReceiptVerification }): PreparedWalletPayment {
    const evidence = {
      format: verified.format, verificationLevel: verified.verificationLevel, rawTransaction: verified.rawTransaction,
      signedReceipt: verified.signedReceipt, receiptDigest: verified.receiptDigest, receiptKey: { ...verified.receiptKey },
    };
    return {
      ...evidence, accepted, idempotencyKey, verification: verified.verification, txHash: verified.verification.txHash,
      paymentHeader: encodePaymentPayloadHeader({ x402Version: X402_VERSION, resource: required.resource, accepted,
        payload: { ...evidence, orderSecret: stored.orderSecret }, extensions: required.extensions ?? {} }),
    };
  }

  /**
   * Every send goes through here. The store or the network may have taken their time, so the offer's end is looked at once
   * more; a payment that would come too late stays kept and unsent. The answer proves nothing either way; only the receipt does.
   */
  async #send(payment: StoredWalletPayment, accepted: PaymentRequirements): Promise<unknown> {
    if (this.#expired(accepted)) return undefined;
    try {
      await this.#config.rpc.send(payment.rawTransaction);
      return undefined;
    } catch (error) {
      return error;
    }
  }

  async #receipt(txHash: string): Promise<Record<string, unknown> | undefined> {
    try {
      return await this.#config.rpc.receipt(txHash) ?? undefined;
    } catch (error) {
      if (error instanceof PaymentRpcError || error instanceof TypeError || /^rpc-http-(?:429|5\d\d)$/u.test((error as Error).message)) return undefined;
      throw error;
    }
  }

  /** The network's own signature over the outcome of exactly these bytes; whatever else a machine answers is no answer. */
  async #signedReceipt(result: Record<string, unknown>, raw: Uint8Array): Promise<SequencerReceiptVerification | undefined> {
    const receipt = result["receipt"];
    if (result["rung"] === "submitted" || typeof receipt !== "string" || !/^0x(?:[0-9a-f]{2}){1,65536}$/u.test(receipt)) return undefined;
    try {
      return await verifySequencerReceipt(fromHex(receipt), raw, this.#config.receiptKeys);
    } catch {
      return undefined;
    }
  }

  #changed(paymentRequiredHeader: string, required: PaymentRequired, accepted: PaymentRequirements): boolean {
    try {
      const now = this.#readOffer(paymentRequiredHeader);
      const terms = (offer: PaymentRequired, one: PaymentRequirements): string =>
        encodePaymentRequiredHeader({ x402Version: X402_VERSION, resource: { url: offer.resource.url }, accepts: [one] });
      return terms(now.required, now.accepted) !== terms(required, accepted);
    } catch {
      return true;
    }
  }

  async #nonceUsed(raw: Uint8Array): Promise<boolean> {
    try {
      return quantity(await this.#config.rpc.call("eth_getTransactionCount", [this.#address, "latest"])) > decodeRawEip1559(raw).nonce;
    } catch {
      return false;
    }
  }

  /** Two payments signed at the same moment would take the same place in the wallet's order. */
  #oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#sending.then(work, work);
    this.#sending = next.catch(() => undefined);
    return next;
  }
}

/** Same shop and same page; an offer that names a query must name the one that was asked. */
function offeredHere(offered: string, requested: string): boolean {
  let offer: URL;
  let request: URL;
  try {
    offer = new URL(offered);
    request = new URL(requested, globalThis.location?.href);
  } catch {
    return false;
  }
  return offer.origin !== "null" && offer.origin === request.origin && offer.pathname === request.pathname && offer.search === request.search;
}

/** The signed bytes of an ordinary transaction as a node describes it; the caller compares their hash. */
function signedTransaction(value: unknown): Uint8Array | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const found = value as Readonly<Record<string, unknown>>;
  const [to, input, list] = [found["to"], found["input"], found["accessList"]];
  if (found["type"] !== "0x2" || typeof to !== "string" || !/^0x[0-9a-fA-F]{40}$/u.test(to) || typeof input !== "string"
    || !/^0x(?:[0-9a-f]{2})*$/u.test(input) || !Array.isArray(list)) return undefined;
  try {
    const unsigned = encodeUnsignedEip1559({ chainId: quantity(found["chainId"]), nonce: quantity(found["nonce"]),
      maxPriorityFeePerGas: quantity(found["maxPriorityFeePerGas"]), maxFeePerGas: quantity(found["maxFeePerGas"]),
      gasLimit: quantity(found["gas"]), to: fromHex(to.toLowerCase()), value: quantity(found["value"]), data: fromHex(input),
      accessList: list.map((entry: { readonly address: string; readonly storageKeys: readonly string[] }) => ({
        address: fromHex(entry.address.toLowerCase()), storageKeys: entry.storageKeys.map(fromHex) })) });
    const head = unsigned[1] as number;
    const fields = unsigned.subarray(head < 0xf8 ? 2 : 2 + head - 0xf7);
    const signature = [found["yParity"] ?? found["v"], found["r"], found["s"]].map((part) => rlpNumber(quantity(part)));
    const size = fields.length + signature.reduce((total, part) => total + part.length, 0);
    const length = numberBytes(BigInt(size));
    const prefix = size < 56 ? [0xc0 + size] : [0xf7 + length.length, ...length];
    return Uint8Array.from([2, ...prefix, ...fields, ...signature.flatMap((part) => [...part])]);
  } catch {
    return undefined;
  }
}

function rlpNumber(value: bigint): Uint8Array {
  const bytes = numberBytes(value);
  return bytes.length === 1 && (bytes[0] as number) < 0x80 ? bytes : Uint8Array.from([0x80 + bytes.length, ...bytes]);
}

function numberBytes(value: bigint): Uint8Array {
  if (value === 0n) return new Uint8Array();
  const digits = value.toString(16);
  return fromHex(`0x${digits.length % 2 === 0 ? "" : "0"}${digits}`);
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function quantity(value: unknown): bigint {
  if (typeof value !== "string" || !/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/u.test(value)) throw new MiddlewareError("verification-failure");
  return BigInt(value);
}

function toHex(value: Uint8Array): string {
  return `0x${Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function fromHex(value: string): Uint8Array {
  return Uint8Array.from(value.slice(2).match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
}
