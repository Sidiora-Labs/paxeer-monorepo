import { SequencerReceiptVerificationError, decodeRawEip1559, keccak256, verifySequencerReceipt, type SequencerReceiptKey } from "@sidioralabs/layerx-sdk";
import { MiddlewareError, walletFulfillmentKey, type FulfillmentRepository, type PaymentRequired } from "./index.js";
import { paymentExpiry } from "./commitment.js";
import { MAX_TRANSACTION_BYTES } from "./rpc.js";
import { PAX_ASSET, isWalletPayment, walletPayTo } from "./wallet.js";

/** Machines of the network are a few blocks apart; a block this far back is known to all of them. */
const SETTLED_BLOCKS = 50n;
const ATTEMPTS = 6;

export interface WalletPaymentEntry {
  readonly txHash: string;
  readonly blockNumber: bigint;
  /** The network's signed time, in milliseconds since 1970. */
  readonly paidAt: bigint;
  readonly from: string;
  /** In PAX base units. */
  readonly amount: bigint;
  /**
   * `opened`: this payment opened an order.
   * `paid-twice`: another payment, `openedBy`, had opened the same order.
   * `late`: every offer at this price had ended when it was paid.
   * `other-form`: not made by a buyer kit; it can never open an order.
   * `not-opened`: no order is recorded for it. The buyer may still show it.
   */
  readonly state: "opened" | "paid-twice" | "late" | "other-form" | "not-opened";
  readonly openedBy?: string;
}

export interface WalletPaymentList {
  readonly payments: readonly WalletPaymentEntry[];
  /** PAX that reached the wallet in another way than a direct transfer, for example through a contract. */
  readonly others: readonly { readonly blockNumber: bigint; readonly amount: bigint }[];
  /**
   * Transactions sent directly to the wallet that the network's signed receipt does not prove. Look at each again: it may
   * hold a payment, and its amount may also stand in `others`.
   */
  readonly unverified: readonly { readonly txHash: string; readonly blockNumber: bigint }[];
  /** Begin the next list here. */
  readonly nextBlock: bigint;
}

export interface WalletPaymentListConfig<T> {
  readonly rpc: { readonly call: (method: string, params: readonly unknown[]) => Promise<unknown> };
  readonly network: string;
  /** The shop's wallet address. */
  readonly shop: string;
  readonly receiptKeys: readonly SequencerReceiptKey[];
  readonly fulfillments: Pick<FulfillmentRepository<T>, "get">;
  /** The offers the shop has made, also those that have ended. */
  readonly offers: readonly PaymentRequired[];
  readonly fromBlock: bigint;
  readonly toBlock?: bigint;
  readonly wait?: (delayMs: number) => Promise<void>;
}

/**
 * Every PAX payment that reached the shop's wallet, and what became of it. It only reads; sending money back is the
 * shop's own decision. A node keeps older balances for a few hours, so ask at least once an hour and go on from `nextBlock`.
 */
export async function listWalletPayments<T>(config: WalletPaymentListConfig<T>): Promise<WalletPaymentList> {
  const { rpc, network, fromBlock } = config;
  const shop = config.shop.toLowerCase();
  const payTo = walletPayTo(shop);
  const call = async (method: string, params: readonly unknown[]): Promise<unknown> => {
    for (let attempt = 1; ; attempt += 1) {
      try { return await rpc.call(method, params); }
      catch (error) { if (attempt === ATTEMPTS) throw error; }
      await (config.wait ?? wait)(250 * attempt);
    }
  };
  if (network !== `eip155:${quantity(await call("eth_chainId", []))}`) throw new MiddlewareError("unsupported-payment");
  const head = quantity(await call("eth_blockNumber", [])) - SETTLED_BLOCKS;
  const toBlock = config.toBlock !== undefined && config.toBlock < head ? config.toBlock : head;
  const payments: WalletPaymentEntry[] = [];
  const others: { readonly blockNumber: bigint; readonly amount: bigint }[] = [];
  const unverified: { readonly txHash: string; readonly blockNumber: bigint }[] = [];
  if (fromBlock < 1n) throw new MiddlewareError("invalid-payment-payload");
  if (toBlock < fromBlock) return { payments, others, unverified, nextBlock: fromBlock };

  type Account = { readonly balance: bigint; readonly sent: bigint };
  const account = async (block: bigint): Promise<Account> => {
    const [balance, sent] = await Promise.all(["eth_getBalance", "eth_getTransactionCount"].map((method) => call(method, [shop, hex(block)])));
    return { balance: quantity(balance), sent: quantity(sent) };
  };

  const entry = async (txHash: string, blockNumber: bigint): Promise<WalletPaymentEntry | undefined> => {
    const bytes = await call("eth_getRawTransactionByHash", [txHash]);
    if (typeof bytes !== "string") throw new MiddlewareError("verification-failure");
    const result = await call("pax_sequencerReceipt", [txHash]);
    const proven = await verified(txHash, bytes, result, config.receiptKeys);
    if (proven === undefined) {
      unverified.push({ txHash, blockNumber });
      return undefined;
    }
    const { raw, receipt } = proven;
    if (receipt.resultCode !== 0 || receipt.amount === 0n || toHex(receipt.asset) !== `0x${PAX_ASSET}`
      || toHex(receipt.to) !== `0x${payTo}` || toHex(receipt.from) === `0x${payTo}`) return undefined;
    const paid = { txHash, blockNumber, paidAt: receipt.timestamp, from: `0x${toHex(receipt.from).slice(26)}`, amount: receipt.amount };
    const reference = orderReference(raw);
    if (reference === undefined) return { ...paid, state: "other-form" };
    const stored = await config.fulfillments.get(await walletFulfillmentKey({ network, payTo }, reference));
    if (stored !== undefined) return stored.txHash === txHash ? { ...paid, state: "opened" } : { ...paid, state: "paid-twice", openedBy: stored.txHash };
    const ends = config.offers.flatMap((offer) => offer.accepts)
      .filter((offer) => isWalletPayment(offer) && offer.network === network && BigInt(offer.amount) === receipt.amount
        && offer.payTo.toLowerCase().replace(/^0x/u, "") === payTo)
      .map((offer) => paymentExpiry(offer.extra) ?? 0n);
    return { ...paid, state: ends.length > 0 && ends.every((end) => receipt.timestamp >= end * 1000n) ? "late" : "not-opened" };
  };

  const read = async (blockNumber: bigint, before: Account, after: Account): Promise<void> => {
    const block = await call("eth_getBlockByNumber", [hex(blockNumber), true]) as { readonly number: unknown; readonly transactions: readonly { readonly hash: string; readonly to: string | null }[] } | null;
    if (block === null || quantity(block.number) !== blockNumber) throw new MiddlewareError("verification-failure");
    let direct = 0n;
    for (const transaction of block.transactions) {
      if (transaction.to?.toLowerCase() !== shop) continue;
      const found = await entry(transaction.hash, blockNumber);
      if (found === undefined) continue;
      payments.push(found);
      direct += found.amount;
    }
    const amount = after.balance - before.balance - direct;
    // When the shop itself sent something in this block, the difference holds its own spending as well.
    if (before.sent === after.sent && amount !== 0n) others.push({ blockNumber, amount });
  };

  // Without a payment in or out, balance and count stand still, so whole ranges are passed over at once.
  const search = async (low: bigint, before: Account, high: bigint, after: Account): Promise<void> => {
    if (before.balance === after.balance && before.sent === after.sent) return;
    if (high - low === 1n) return read(high, before, after);
    const middle = (low + high) / 2n;
    const between = await account(middle);
    await search(low, before, middle, between);
    await search(middle, between, high, after);
  };
  await search(fromBlock - 1n, await account(fromBlock - 1n), toBlock, await account(toBlock));
  return { payments, others, unverified, nextBlock: toBlock + 1n };
}

/** Anybody can send the shop a transaction that cannot be verified, so that is an answer and not a fault of the whole list. */
async function verified(txHash: string, bytes: string, result: unknown, receiptKeys: readonly SequencerReceiptKey[]) {
  try {
    const raw = hexBytes(bytes);
    if (toHex(keccak256(raw)) !== txHash || typeof result !== "object" || result === null) return undefined;
    const { receipt } = await verifySequencerReceipt(hexBytes((result as Readonly<Record<string, unknown>>)["receipt"]), raw, receiptKeys);
    return { raw, receipt };
  } catch (error) {
    if (error instanceof MiddlewareError || error instanceof SequencerReceiptVerificationError) return undefined;
    throw error;
  }
}

/** The mark of a payment made by a buyer kit; nothing for any other form. */
function orderReference(raw: Uint8Array): Uint8Array | undefined {
  try {
    const { data } = decodeRawEip1559(raw);
    return data.length === 32 ? data : undefined;
  } catch {
    return undefined;
  }
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function quantity(value: unknown): bigint {
  if (typeof value !== "string" || !/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/u.test(value)) throw new MiddlewareError("verification-failure");
  return BigInt(value);
}

function hex(value: bigint): string {
  return `0x${value.toString(16)}`;
}

function toHex(value: Uint8Array): string {
  return `0x${Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function hexBytes(value: unknown): Uint8Array {
  if (typeof value !== "string" || value.length % 2 !== 0 || value.length > 2 + 2 * MAX_TRANSACTION_BYTES
    || !/^0x[0-9a-f]+$/u.test(value)) throw new MiddlewareError("verification-failure");
  return Uint8Array.from(value.slice(2).match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16));
}
