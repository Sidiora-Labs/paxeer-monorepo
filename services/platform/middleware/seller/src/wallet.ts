import { decodeRawEip1559, keccak256, recoverEip1559Sender, type SignedEip1559Transaction, type SequencerReceiptVerification } from "@sidioralabs/layerx-sdk";
import { MiddlewareError, type PaymentPayload, type PaymentRequirements } from "./index.js";
import { paymentExpiry, paymentMethod, paymentPurpose } from "./commitment.js";
import type { PaymentExactEvent } from "./ledger.js";

/** SHA-256 of the network's PAX denomination, the asset of a signed receipt for an ordinary transfer. */
export const PAX_ASSET = "0e237584332fc3e1f1672d80a167a8d027597a64b34f4be18951e60babdd4f73";
export const ORDER_SECRET_BYTES = 32;
/** The `method` of an offer that is paid with an ordinary transfer from the buyer's wallet. */
export const WALLET_PAYMENT_METHOD = "transfer";

// The network's own programs live at the lowest addresses and may answer as if they were plain wallets.
const BUILT_IN_ADDRESS = /^0{32}/u;
const ORDER_REFERENCE_DOMAIN = new TextEncoder().encode("paxeer/shop-payment/v1\0");

/** Whether an offer asks for PAX straight from the buyer's wallet. It says so itself; the asset alone does not. */
export function isWalletPayment(requirements: Pick<PaymentRequirements, "asset" | "extra">): boolean {
  return plainHex(requirements.asset) === PAX_ASSET && paymentMethod(requirements.extra) === WALLET_PAYMENT_METHOD;
}

/** The payTo value of a wallet address. */
export function walletPayTo(address: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/u.test(address) || BUILT_IN_ADDRESS.test(address.slice(2))) {
    throw new MiddlewareError("invalid-payment-required");
  }
  return address.slice(2).toLowerCase().padStart(64, "0");
}

/** The wallet address an offer pays, as 20 bytes. */
export function walletRecipient(requirements: Pick<PaymentRequirements, "payTo">): Uint8Array {
  const payTo = plainHex(requirements.payTo);
  if (!/^0{24}[0-9a-f]{40}$/u.test(payTo) || BUILT_IN_ADDRESS.test(payTo.slice(24))) throw new MiddlewareError("invalid-payment-required");
  return hexBytes(payTo.slice(24));
}

export function validateWalletRequirements(requirements: PaymentRequirements): void {
  if (paymentMethod(requirements.extra) !== WALLET_PAYMENT_METHOD) return;
  if (!isWalletPayment(requirements)) throw new MiddlewareError("invalid-payment-required");
  walletRecipient(requirements);
  if (requirements.scheme !== "exact" || BigInt(requirements.amount) === 0n
    || paymentExpiry(requirements.extra) === undefined || paymentPurpose(requirements.extra) !== undefined) throw new MiddlewareError("invalid-payment-required");
}

/** A shop's wallet that was looked up on the network: an ordinary wallet, with no program behind its address. */
export class ShopWallet {
  readonly #network: string;
  readonly #payTo: string;

  private constructor(network: string, payTo: string) {
    this.#network = network;
    this.#payTo = payTo;
  }

  /** Ask once when the shop starts, before the first offer. */
  public static async open(rpc: { readonly call: (method: string, params: readonly unknown[]) => Promise<unknown> },
    network: string, address: string): Promise<ShopWallet> {
    const payTo = walletPayTo(address);
    const chainId = /^eip155:([1-9][0-9]{0,9})$/u.exec(network)?.[1];
    if (chainId === undefined || await rpc.call("eth_chainId", []) !== `0x${BigInt(chainId).toString(16)}`
      || await rpc.call("eth_getCode", [address.toLowerCase(), "latest"]) !== "0x") throw new MiddlewareError("unsupported-payment");
    return new ShopWallet(network, payTo);
  }

  public get payTo(): string { return this.#payTo; }

  public receives(requirements: Pick<PaymentRequirements, "network" | "payTo">): boolean {
    return requirements.network === this.#network && plainHex(requirements.payTo) === this.#payTo;
  }
}

/**
 * The 32 bytes a wallet payment carries in its data. They tie the payment to one payer, shop, price and
 * resource, and only the buyer knows the secret behind them, so a payment seen on the network
 * cannot be presented by anybody else.
 *
 * keccak256 over, in this order: the domain, chain number (8 bytes, big-endian), payer (20), shop (20),
 * amount in PAX base units (32, big-endian), keccak256 of the resource URL in UTF-8 as the offer writes it (32), secret (32).
 */
export function walletPaymentReference(
  requirements: PaymentRequirements,
  resourceUrl: string,
  payer: string,
  orderSecret: Uint8Array,
): Uint8Array {
  const chainId = /^eip155:([1-9][0-9]{0,9})$/u.exec(requirements.network)?.[1];
  if (!(orderSecret instanceof Uint8Array) || orderSecret.length !== ORDER_SECRET_BYTES
    || orderSecret.every((byte) => byte === 0) || chainId === undefined
    || !/^0x[0-9a-fA-F]{40}$/u.test(payer)) throw new MiddlewareError("invalid-payment-payload");
  const number = (value: bigint, size: number): Uint8Array => hexBytes(value.toString(16).padStart(size * 2, "0"));
  const parts = [ORDER_REFERENCE_DOMAIN, number(BigInt(chainId), 8), hexBytes(payer.slice(2)), walletRecipient(requirements),
    number(BigInt(requirements.amount), 32), keccak256(new TextEncoder().encode(resourceUrl)), orderSecret];
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return keccak256(bytes);
}

/** Checks the buyer's secret against the paid bytes; returns the payload without it, and the reference that was paid. */
export function openWalletPayload(
  payload: PaymentPayload,
  requirements: PaymentRequirements,
  resourceUrl: string,
): { readonly payload: PaymentPayload; readonly reference: Uint8Array } {
  const { orderSecret, ...evidence } = payload.payload;
  const raw = evidence["rawTransaction"];
  if (typeof orderSecret !== "string" || !/^0x[0-9a-f]{64}$/u.test(orderSecret)
    || typeof raw !== "string" || !/^0x(?:[0-9a-f]{2})+$/u.test(raw)) {
    throw new MiddlewareError("invalid-payment-payload");
  }
  let data: Uint8Array;
  let payer: string;
  try {
    const bytes = hexBytes(raw.slice(2));
    data = decodeRawEip1559(bytes).data;
    payer = recoverEip1559Sender(bytes);
  } catch (error) {
    throw new MiddlewareError("invalid-payment-payload", undefined, { cause: error });
  }
  if (!equal(data, walletPaymentReference(requirements, resourceUrl, payer, hexBytes(orderSecret.slice(2))))) {
    throw new MiddlewareError("verification-failure");
  }
  return { payload: { ...payload, payload: evidence }, reference: data };
}

/** Reads an ordinary transfer as a payment; the caller has authenticated receipt and transaction. */
export function walletPayment(
  transaction: SignedEip1559Transaction,
  { receipt }: SequencerReceiptVerification,
): PaymentExactEvent {
  if (transaction.data.length !== 32 || transaction.to.length !== 20 || transaction.value === 0n
    || receipt.amount !== transaction.value || !equal(receipt.asset, hexBytes(PAX_ASSET))) {
    throw new MiddlewareError("verification-failure");
  }
  return {
    paymentReference: transaction.data.slice(), from: receipt.from.slice(), to: receipt.to.slice(),
    assetId: receipt.asset.slice(), amount: receipt.amount,
  };
}

function plainHex(value: string): string {
  return (value.startsWith("0x") ? value.slice(2) : value).toLowerCase();
}

function hexBytes(value: string): Uint8Array {
  return Uint8Array.from(value.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
}

function equal(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}
