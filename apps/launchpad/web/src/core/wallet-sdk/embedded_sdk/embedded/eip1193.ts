/**
 * EIP-1193 bridge for the Paxeer Embedded Wallet.
 *
 * The new `@paxeer/wallet` SDK is a REST client over `connect.paxportwallet.com`,
 * not a wallet provider. wagmi v2 connectors expect an EIP-1193 provider, so
 * this module synthesizes one:
 *
 *   wallet methods   (eth_sendTransaction, personal_sign, …)
 *     → forwarded to the SDK (server signs + broadcasts)
 *
 *   read methods     (eth_call, eth_getBalance, eth_blockNumber, …)
 *     → forwarded to the public Paxeer RPC over fetch
 *
 *   chain management (eth_chainId, wallet_switchEthereumChain)
 *     → handled locally; we are single-chain (125) for now
 *
 *   auth state changes
 *     → emitted as `accountsChanged` / `connect` / `disconnect` events
 *
 * Supabase OAuth flows redirect away from the page, so the bridge must
 * survive a full reload — every method re-reads the session from the SDK.
 */

import { cancelPayment, withSpendLimits, type SpendReview } from "./spend";
import { rememberAnswer } from "./send-receipt";
import { onOrderMined, onOrderReview, orderMined } from "./order-review";
import { approvalBatches, type ApprovalDeployment } from "./approval-batch";
import type {
  PaxeerWallet,
  SigningSession,
  TypedDataPayload,
  TxRequest,
} from "./sdk";
import type { Session } from "@supabase/supabase-js";
import {
  getAddress as toChecksum,
  hashTypedData,
  parseTransaction,
  recoverMessageAddress,
  recoverTransactionAddress,
  recoverTypedDataAddress,
  type Hex,
  type TypedDataDefinition,
  type TransactionSerialized,
} from "viem";

type RequestArgs = {
  method: string;
  params?: unknown[] | Record<string, unknown>;
};
type Listener = (...args: unknown[]) => void;

export type EIP1193Event =
  | "connect"
  | "disconnect"
  | "accountsChanged"
  | "chainChanged"
  | "message";

export interface PaxeerEIP1193Provider {
  readonly isPaxeerEmbedded: true;
  request(args: RequestArgs): Promise<unknown>;
  on(event: string, listener: Listener): void;
  removeListener(event: string, listener: Listener): void;
  /** Tear down listeners + auth subscription. Called by the connector on disconnect. */
  destroy(): void;
}

export interface PaxeerProviderOptions {
  wallet: PaxeerWallet;
  chainId: number;
  rpcUrl: string;
  fixtureDeployment?: ApprovalDeployment;
  fetchImpl?: typeof fetch;
  nonceWaitTimeoutMs?: number;
}

export function createPaxeerEIP1193Provider(
  opts: PaxeerProviderOptions,
): PaxeerEIP1193Provider {
  const { wallet, chainId, rpcUrl } = opts;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const chainIdHex = `0x${chainId.toString(16)}`;
  const nonceWaitTimeoutMs =
    opts.nonceWaitTimeoutMs === undefined ? 15_000 : opts.nonceWaitTimeoutMs;
  if (
    !Number.isSafeInteger(nonceWaitTimeoutMs) ||
    nonceWaitTimeoutMs <= 0 ||
    nonceWaitTimeoutMs > 60_000
  )
    throw new Error("nonceWaitTimeoutMs must be an integer from 1 to 60000");
  const owner = {};
  const pending = new Map<string, { hash: Hex; nonce?: number }>();
  const stopMined = onOrderMined((chain, hash) => {
    if (chain !== chainId) return;
    for (const [account, previous] of pending) {
      if (previous.hash.toLowerCase() === hash) pending.delete(account);
    }
  });
  let fees: { at: number; base: bigint; tip: bigint } | undefined;
  let refreshing: AbortController | undefined;
  const sendTurns = new Map<string, Promise<void>>();

  const listeners = new Map<EIP1193Event, Set<Listener>>();
  let cachedIdentity: {
    address: Hex;
    userId: string;
    accessToken: string;
    epoch: number;
    sampledAt?: number;
  } | null = null;
  let rpcId = 0;
  let principalEpoch = 0;
  let connection: { epoch: number; at: number } | undefined;
  let destroyed = false;

  function emit(event: EIP1193Event, ...args: unknown[]): void {
    const set = listeners.get(event);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(...args);
      } catch {
        /* swallow — wagmi listeners must not break our auth flow */
      }
    }
  }

  function refusal(code: number, message: string): Error & { code: number } {
    return Object.assign(new Error(message), { code });
  }

  function requireAccount(value: unknown, account: Hex): void {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value)) {
      throw refusal(-32602, "a valid account address is required");
    }
    if (value.toLowerCase() !== account.toLowerCase()) {
      throw refusal(
        4100,
        "the requested signer is not the authenticated wallet",
      );
    }
  }

  function requireChain(value: unknown): void {
    if (
      (typeof value !== "number" &&
        typeof value !== "string" &&
        typeof value !== "bigint") ||
      (typeof value === "number" && !Number.isSafeInteger(value)) ||
      (typeof value === "string" && !/^(?:[0-9]+|0x[0-9a-fA-F]+)$/.test(value))
    ) {
      throw refusal(-32602, "a valid chainId is required");
    }
    if (BigInt(value) !== BigInt(chainId))
      throw refusal(4901, "the requested chain is not connected");
  }

  async function signerContext(allowRecentIdentity = false): Promise<{
    sampledAt: number;
    address: Hex;
    binding: SigningSession;
  }> {
    const epoch = principalEpoch;
    const assertCurrent = (): void => {
      if (destroyed || principalEpoch !== epoch)
        throw refusal(4100, "the wallet session changed");
    };
    const session = await wallet.getSession();
    assertCurrent();
    if (!session?.access_token)
      throw refusal(4100, "the wallet is not authenticated");
    const binding: SigningSession = {
      userId: session.user.id,
      accessToken: session.access_token,
      assertCurrent,
    };
    // Sends and the post-connect account check may reuse a validated address.
    // Re-read auth in case another tab changed sessions before its event arrived.
    const identity = cachedIdentity;
    const sampledAt = Date.now();
    const sameSession = identity?.epoch === epoch &&
      identity.userId === binding.userId && identity.accessToken === binding.accessToken;
    if (allowRecentIdentity && sameSession && identity.sampledAt !== undefined &&
        sampledAt >= identity.sampledAt && sampledAt - identity.sampledAt < 30_000) {
      return { address: identity.address, binding, sampledAt: identity.sampledAt };
    }
    try {
      const result = await wallet.getWallet(binding);
      assertCurrent();
      requireChain(result.wallet.chain_id);
      requireChain(result.chain.id);
      const address = toChecksum(result.wallet.address);
      if (sameSession && identity === cachedIdentity)
        identity.sampledAt = identity.address === address ? sampledAt : undefined;
      return { address, binding, sampledAt };
    } catch (error) {
      if (sameSession && identity === cachedIdentity) identity.sampledAt = undefined;
      throw error;
    }
  }

  async function getAddress(
    epoch = principalEpoch,
    expectedSession?: Session,
    allowRecentIdentity = false,
  ): Promise<Hex | null> {
    try {
      if (destroyed || epoch !== principalEpoch) return null;
      const { address, binding, sampledAt } = await signerContext(allowRecentIdentity);
      binding.assertCurrent();
      if (
        destroyed ||
        epoch !== principalEpoch ||
        (expectedSession &&
          (binding.userId !== expectedSession.user.id ||
            binding.accessToken !== expectedSession.access_token))
      )
        return null;
      if (!cachedIdentity) void refreshFees();
      cachedIdentity = {
        address,
        userId: binding.userId,
        accessToken: binding.accessToken,
        epoch,
        sampledAt,
      };
      return address;
    } catch {
      return null;
    }
  }

  function checkResponse(
    response: { address: Hex; chain_id?: number },
    account: Hex,
    transaction = false,
  ): void {
    requireAccount(response.address, account);
    if (transaction) requireChain(response.chain_id);
  }

  function signatureField(value: unknown): Hex {
    if (typeof value !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(value)) {
      throw refusal(-32603, "the gateway returned an invalid signature");
    }
    return value as Hex;
  }

  function transactionRequest(args: unknown[], address: Hex): TxRequest {
    const tx = args[0];
    if (!isRecord(tx))
      throw refusal(-32602, "a transaction object is required");
    if (tx.from !== undefined) requireAccount(tx.from, address);
    if (tx.chainId !== undefined) requireChain(tx.chainId);
    return {
      to: tx.to as Hex | undefined,
      value: quantity(tx.value, "value"),
      data: tx.data as Hex | undefined,
      gas: transactionGas(tx),
      maxFeePerGas: quantity(tx.maxFeePerGas, "maxFeePerGas"),
      maxPriorityFeePerGas: quantity(
        tx.maxPriorityFeePerGas,
        "maxPriorityFeePerGas",
      ),
      nonce: nonce(tx.nonce),
      chainId,
    };
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  function typedDataRequest(raw: unknown): TypedDataPayload {
    let parsed: unknown = raw;
    if (typeof raw === "string") {
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw refusal(-32602, "typed data must be valid JSON");
      }
    }
    if (
      !isRecord(parsed) ||
      !isRecord(parsed.types) ||
      !isRecord(parsed.message) ||
      (parsed.domain !== undefined && !isRecord(parsed.domain)) ||
      typeof parsed.primaryType !== "string" ||
      !parsed.primaryType
    ) {
      throw refusal(
        -32602,
        "typed data requires domain, types, primaryType and message",
      );
    }
    const domain = parsed.domain ?? {};
    if (isRecord(domain) && domain.chainId !== undefined)
      requireChain(domain.chainId);
    for (const fields of Object.values(parsed.types)) {
      if (
        !Array.isArray(fields) ||
        fields.some(
          (field) =>
            !isRecord(field) ||
            typeof field.name !== "string" ||
            !field.name ||
            typeof field.type !== "string" ||
            !field.type,
        )
      ) {
        throw refusal(-32602, "typed data fields require names and types");
      }
    }
    const document = {
      domain,
      types: parsed.types,
      primaryType: parsed.primaryType,
      message: parsed.message,
    } as TypedDataPayload;
    try {
      hashTypedData(document as unknown as TypedDataDefinition);
    } catch {
      throw refusal(-32602, "typed data cannot be encoded");
    }
    return document;
  }

  function quantity(value: unknown, field: string): bigint | undefined {
    if (value === undefined) return undefined;
    let parsed: bigint;
    if (typeof value === "bigint") parsed = value;
    else if (typeof value === "number" && Number.isSafeInteger(value))
      parsed = BigInt(value);
    else if (
      typeof value === "string" &&
      /^(?:0|[1-9][0-9]*|0x[0-9a-fA-F]+)$/.test(value)
    )
      parsed = BigInt(value);
    else throw refusal(-32602, `${field} must be an unsigned integer`);
    if (parsed < 0n || parsed > (1n << 256n) - 1n)
      throw refusal(-32602, `${field} is out of range`);
    return parsed;
  }

  function nonce(value: unknown): number | undefined {
    const parsed = quantity(value, "nonce");
    if (parsed === undefined) return undefined;
    if (parsed > BigInt(Number.MAX_SAFE_INTEGER))
      throw refusal(-32602, "nonce is out of range");
    return Number(parsed);
  }

  function transactionGas(tx: Record<string, unknown>): bigint | undefined {
    const gas = quantity(tx.gas, "gas");
    const gasLimit = quantity(tx.gasLimit, "gasLimit");
    if (gas !== undefined && gasLimit !== undefined && gas !== gasLimit)
      throw refusal(-32602, "gas and gasLimit must agree");
    return gas ?? gasLimit;
  }

  async function rpcCall(
    method: string,
    params: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const id = ++rpcId;
    const res = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        params: params ?? [],
      }),
      ...(signal ? { signal } : {}),
    });
    const json = (await res.json()) as {
      result?: unknown;
      error?: { code: number; message: string };
    };
    if (json.error) {
      const err = new Error(json.error.message) as Error & { code?: number };
      err.code = json.error.code;
      throw err;
    }
    const receipt = json.result;
    if (
      method === "eth_getTransactionReceipt" &&
      Array.isArray(params) && typeof params[0] === "string" &&
      isRecord(receipt) && typeof receipt.transactionHash === "string" &&
      receipt.transactionHash.toLowerCase() === params[0].toLowerCase() &&
      typeof receipt.blockHash === "string" && /^0x[\da-f]{64}$/i.test(receipt.blockHash) &&
      typeof receipt.blockNumber === "string" && /^0x[\da-f]+$/i.test(receipt.blockNumber) &&
      (receipt.status === "0x1" || receipt.status === "0x0")
    ) orderMined(chainId, receipt.transactionHash);
    return json.result;
  }

  async function refreshFees(): Promise<void> {
    if (refreshing || destroyed) return;
    refreshing = new AbortController();
    const { signal } = refreshing;
    const at = Date.now();
    const timer = setTimeout(() => refreshing?.abort(), 10_000);
    try {
      const [block, tip] = await Promise.all([
        rpcCall("eth_getBlockByNumber", ["latest", false], signal),
        rpcCall("eth_maxPriorityFeePerGas", [], signal),
      ]);
      if (signal.aborted || !isRecord(block)) return;
      const base = quantity(block.baseFeePerGas, "baseFeePerGas");
      const priority = quantity(tip, "maxPriorityFeePerGas");
      if (base !== undefined && priority !== undefined)
        fees = { at, base, tip: priority };
    } catch {
      // Missing fees are discovered by the gateway. Keep any usable sample.
      refreshing.abort();
    } finally {
      clearTimeout(timer);
      refreshing = undefined;
    }
  }

  const stopReview = onOrderReview((account) => {
    const identity = cachedIdentity;
    if (!identity || account !== identity.address.toLowerCase()) return;
    const now = Date.now();
    if (!fees || now < fees.at || now - fees.at >= 12_000) void refreshFees();
    if (identity.sampledAt === undefined || now < identity.sampledAt ||
        now - identity.sampledAt >= 12_000)
      void signerContext().catch(() => {}); // A failed read forces validation on send.
  });

  function applyFees(tx: TxRequest): void {
    const age = fees ? Date.now() - fees.at : Infinity;
    if (age > 12_000 || age < 0) void refreshFees();
    if (!fees || age < 0 || age >= 30_000) return;
    if (tx.maxFeePerGas !== undefined || tx.maxPriorityFeePerGas !== undefined)
      return;
    // Match viem's default EIP-1559 multiplier, rounding down before the tip.
    tx.maxFeePerGas = (fees.base * 12n) / 10n + fees.tip;
    tx.maxPriorityFeePerGas = fees.tip;
  }

  async function waitForPrevious(
    address: Hex,
    binding: SigningSession,
  ): Promise<void> {
    const key = address.toLowerCase();
    const previous = pending.get(key);
    if (!previous) return;
    const expiresAt = performance.now() + nonceWaitTimeoutMs;
    let sawCount = false;
    for (;;) {
      binding.assertCurrent();
      if (pending.get(key) !== previous) return;
      const controller = new AbortController();
      const readRemaining = Math.max(0, expiresAt - performance.now());
      let waitTimedOut = false;
      let timer!: ReturnType<typeof setTimeout>;
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => {
            waitTimedOut = readRemaining <= 10_000;
            reject(refusal(-32000, "the transaction count read timed out"));
            controller.abort();
          },
          Math.min(10_000, readRemaining),
        );
      });
      try {
        // A submitted hash can precede the sequencer receipt carrying its nonce.
        if (previous.nonce === undefined) {
          const tx = await Promise.race([
            rpcCall("eth_getTransactionByHash", [previous.hash], controller.signal),
            deadline,
          ]);
          binding.assertCurrent();
          if (tx !== null) {
            if (!isRecord(tx) || tx.hash !== previous.hash || tx.nonce === undefined)
              throw refusal(-32603, "the node returned an invalid transaction");
            requireAccount(tx.from, address);
            previous.nonce = nonce(tx.nonce);
          }
        }
        if (pending.get(key) !== previous) return;
        if (previous.nonce !== undefined) {
          const result = await Promise.race([
            rpcCall("eth_getTransactionCount", [address, "latest"], controller.signal),
            deadline,
          ]);
          binding.assertCurrent();
          if (typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result))
            throw refusal(-32603, "the node returned an invalid transaction count");
          const count = nonce(result);
          if (count === undefined)
            throw refusal(-32603, "the node returned an invalid transaction count");
          sawCount = true;
          if (count > previous.nonce) {
            pending.delete(key);
            return;
          }
        }
      } catch (error) {
        if (!waitTimedOut || !sawCount) throw error;
        while (performance.now() < expiresAt)
          await new Promise<void>((resolve) =>
            setTimeout(resolve, Math.ceil(expiresAt - performance.now())),
          );
        binding.assertCurrent();
        pending.delete(key);
        return;
      } finally {
        clearTimeout(timer);
      }
      if (pending.get(key) !== previous) return;
      const remaining = expiresAt - performance.now();
      if (remaining > 0)
        await new Promise<void>((resolve) =>
          setTimeout(resolve, Math.ceil(Math.min(250, remaining))),
        );
      binding.assertCurrent();
      if (performance.now() >= expiresAt) {
        if (!sawCount) throw refusal(-32000, "the preceding transaction is unavailable");
        pending.delete(key);
        return;
      }
    }
  }

  async function sendTransaction(
    tx: TxRequest,
    address: Hex,
    binding: SigningSession,
    review?: SpendReview,
  ): Promise<Hex> {
    const key = address.toLowerCase();
    const before = sendTurns.get(key);
    let release!: () => void;
    const turn = new Promise<void>((resolve) => {
      release = resolve;
    });
    sendTurns.set(key, turn);
    try {
      await before;
      binding.assertCurrent();
      const assigned = tx.nonce === undefined;
      if (assigned) await waitForPrevious(address, binding);
      binding.assertCurrent();
      applyFees(tx);
      const response = await withSpendLimits(wallet, owner, binding, tx, code =>
        code ? wallet.sendTransaction(tx, binding, code) : wallet.sendTransaction(tx, binding), review);
      binding.assertCurrent();
      checkResponse(response, address, true);
      if (!/^0x[0-9a-fA-F]{64}$/.test(response.tx_hash))
        throw refusal(
          -32603,
          "the gateway returned an invalid transaction hash",
        );
      if (assigned) {
        const receipt = response.receipt;
        const matches = typeof receipt?.txHash === "string" &&
          receipt.txHash.toLowerCase() === response.tx_hash.toLowerCase();
        if (!matches || receipt.rung !== "committed") {
          pending.set(key, {
            hash: response.tx_hash,
            nonce: matches ? nonce(receipt.nonce) : undefined,
          });
        }
      }
      rememberAnswer(response, tx);
      return response.tx_hash;
    } finally {
      release();
      if (sendTurns.get(key) === turn) sendTurns.delete(key);
    }
  }

  const batches = approvalBatches(rpcCall, sendTransaction, opts.fixtureDeployment);

  function asArray(params: RequestArgs["params"]): unknown[] {
    return Array.isArray(params) ? params : params ? [params] : [];
  }

  function decodeMessage(raw: unknown): string {
    if (typeof raw !== "string")
      throw refusal(-32602, "personal_sign requires a message string");
    if (!raw.startsWith("0x")) {
      if (
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          new TextEncoder().encode(raw),
        ) !== raw
      ) {
        throw refusal(-32602, "personal_sign text must be valid UTF-8");
      }
      return raw;
    }
    if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(raw))
      throw refusal(-32602, "personal_sign requires complete hex byte pairs");
    const bytes = new Uint8Array((raw.length - 2) / 2);
    for (let i = 0; i < bytes.length; i++)
      bytes[i] = Number.parseInt(raw.slice(2 + i * 2, 4 + i * 2), 16);
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      );
    } catch {
      throw refusal(-32602, "personal_sign bytes must be UTF-8 text");
    }
  }

  // Invalidate synchronously, before consumers observe a replacement principal.
  const unsubAuth = wallet.onAuthStateChange(
    (event, session: Session | null) => {
      if (destroyed) return;
      // A token rotation does not change the selected account. Fence old
      // signing requests without telling wagmi the user disconnected.
      if (session && cachedIdentity?.userId === session.user.id) {
        if (cachedIdentity.accessToken === session.access_token) return;
        if (event === "TOKEN_REFRESHED") {
          cancelPayment(owner);
          cachedIdentity = { ...cachedIdentity, sampledAt: undefined, accessToken: session.access_token, epoch: ++principalEpoch };
          return;
        }
      }
      cancelPayment(owner);
      const epoch = ++principalEpoch;
      const before = cachedIdentity;
      cachedIdentity = null;
      if (before) emit("accountsChanged", []);
      if (!session) {
        if (before)
          emit("disconnect", { code: 4900, message: "user signed out" });
        return;
      }
      void (async () => {
        const address = await getAddress(epoch, session);
        if (destroyed || epoch !== principalEpoch) return;
        if (!address) {
          if (before)
            emit("disconnect", { code: 4900, message: "wallet unavailable" });
          return;
        }
        emit("accountsChanged", [address]);
        if (!before || before.userId !== session.user.id)
          emit("connect", { chainId: chainIdHex });
      })();
    },
  );

  return {
    isPaxeerEmbedded: true as const,

    async request({ method, params }: RequestArgs): Promise<unknown> {
      let args = asArray(params);
      let review: SpendReview | undefined;
      if (method === "paxeer_reviewPayment") {
        const [intent, operation, payment] = args;
        if (!isRecord(intent) || typeof intent.amount !== "number" ||
            !Number.isFinite(intent.amount) || intent.amount <= 0 ||
            !(intent.signal instanceof AbortSignal) || intent.signal.aborted ||
            typeof operation !== "string" || !Array.isArray(payment) ||
            !["eth_sendTransaction", "eth_signTransaction", "eth_signTypedData_v4", "wallet_sendCalls"].includes(operation))
          throw refusal(-32602, "Invalid payment review");
        review = { amount: intent.amount, signal: intent.signal };
        method = operation;
        args = payment;
      }
      if (
        [
          "eth_sendTransaction",
          "wallet_sendCalls",
          "eth_signTransaction",
          "personal_sign",
          "eth_signTypedData_v4",
        ].includes(method)
      ) {
        try {
          args = structuredClone(args);
        } catch {
          throw refusal(-32602, "signing parameters must be immutable data");
        }
      }

      switch (method) {
        case "eth_chainId":
        case "net_version":
          return method === "net_version" ? String(chainId) : chainIdHex;

        case "eth_accounts": {
          // Both wagmi and the runtime verify the account on connection.
          // Share the verified sample during startup without extending its age.
          const reuse = connection?.epoch === principalEpoch &&
            Date.now() - connection.at < 2_000;
          const addr = await getAddress(principalEpoch, undefined, reuse);
          return addr ? [addr] : [];
        }

        case "eth_requestAccounts": {
          const epoch = principalEpoch;
          const addr = await getAddress(epoch);
          if (!addr) {
            const err = new Error(
              "User is not signed in to the Paxeer Embedded Wallet. Open the connect modal first.",
            ) as Error & { code?: number };
            err.code = 4100;
            throw err;
          }
          connection = { epoch, at: Date.now() };
          return [addr];
        }

        case "wallet_getCapabilities": {
          const chains = args[1];
          if (chainId !== 125 || (Array.isArray(chains) && !chains.includes(chainIdHex))) return {};
          if (args[0] !== undefined) requireAccount(args[0], cachedIdentity?.address ?? (await signerContext()).address);
          return { [chainIdHex]: {
            atomic: { status: "unsupported" },
            paxeerApprovalThenAction: { supported: true },
          } };
        }

        case "wallet_sendCalls": {
          const request = args[0];
          if (chainId !== 125 || args.length !== 1 || !isRecord(request) ||
              request.version !== "2.0.0" || request.atomicRequired !== false ||
              Object.keys(request).some(key => !["version", "chainId", "from", "atomicRequired", "calls"].includes(key)))
            throw refusal(-32602, "Only sequential approval and action batches are supported");
          requireChain(request.chainId);
          const signer = await signerContext(true);
          requireAccount(request.from, signer.address);
          return batches.start(request.calls, { ...signer, review });
        }

        case "wallet_getCallsStatus":
          if (chainId !== 125) throw refusal(4901, "Paxeer is required");
          return batches.status(args[0], () => signerContext(true));

        case "eth_sendTransaction": {
          const { address, binding } = await signerContext(true);
          const tx = transactionRequest(args, address);
          return sendTransaction(tx, address, binding, review);
        }

        case "eth_signTransaction": {
          const { address, binding } = await signerContext();
          const tx = transactionRequest(args, address);
          const response = await withSpendLimits(wallet, owner, binding, tx, code =>
            code ? wallet.signTransaction(tx, binding, code) : wallet.signTransaction(tx, binding), review);
          binding.assertCurrent();
          checkResponse(response, address, true);
          const signed = parseTransaction(response.signed_tx);
          requireChain(signed.chainId);
          requireAccount(
            await recoverTransactionAddress({
              serializedTransaction:
                response.signed_tx as TransactionSerialized,
            }),
            address,
          );
          binding.assertCurrent();
          return response.signed_tx;
        }

        case "personal_sign": {
          const message = decodeMessage(args[0]);
          const { address, binding } = await signerContext();
          requireAccount(args[1], address);
          const response = await wallet.signMessage(message, binding);
          binding.assertCurrent();
          checkResponse(response, address);
          const signature = signatureField(response.signature);
          requireAccount(
            await recoverMessageAddress({ message, signature }),
            address,
          );
          binding.assertCurrent();
          return signature;
        }

        case "eth_sign":
          throw refusal(
            4200,
            "eth_sign requires the maintained SDK construction/digest custody path, which this connector has not admitted",
          );

        case "eth_signTypedData_v4": {
          const typedData = typedDataRequest(args[1]);
          const { address, binding } = await signerContext();
          requireAccount(args[0], address);
          const response = await withSpendLimits(wallet, owner, binding, typedData, code =>
            code ? wallet.signTypedData(typedData, binding, code) : wallet.signTypedData(typedData, binding), review);
          binding.assertCurrent();
          checkResponse(response, address);
          const signature = signatureField(response.signature);
          requireAccount(
            await recoverTypedDataAddress({
              ...typedData,
              signature,
            } as unknown as TypedDataDefinition & { signature: Hex }),
            address,
          );
          binding.assertCurrent();
          return signature;
        }

        case "eth_signTypedData_v3":
        case "eth_signTypedData":
          throw refusal(4200, "only eth_signTypedData_v4 is supported");

        case "wallet_switchEthereumChain": {
          const target = (args[0] as { chainId?: string } | undefined)?.chainId;
          if (target && target.toLowerCase() === chainIdHex) return null;
          const err = new Error(
            `Chain ${target ?? "?"} is not supported by the Paxeer Embedded Wallet (only ${chainIdHex} / 125).`,
          ) as Error & { code?: number };
          err.code = 4902; // Chain Not Added
          throw err;
        }

        case "wallet_addEthereumChain":
          // Single-chain wallet: nothing to add, succeed silently.
          return null;

        case "wallet_getPermissions":
        case "wallet_requestPermissions": {
          const addr = await getAddress();
          return addr
            ? [
                {
                  parentCapability: "eth_accounts",
                  caveats: [
                    { type: "restrictReturnedAccounts", value: [addr] },
                  ],
                },
              ]
            : [];
        }

        // Read methods → forward to public RPC.
        default:
          return rpcCall(method, args);
      }
    },

    on(event: string, listener: Listener): void {
      const key = event as EIP1193Event;
      const set = listeners.get(key) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(key, set);
    },

    removeListener(event: string, listener: Listener): void {
      listeners.get(event as EIP1193Event)?.delete(listener);
    },

    destroy(): void {
      cancelPayment(owner);
      destroyed = true;
      principalEpoch += 1;
      stopReview();
      stopMined();
      unsubAuth();
      listeners.clear();
      cachedIdentity = null;
      pending.clear();
      refreshing?.abort();
    },
  };
}
