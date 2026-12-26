import "server-only";

import type { PrecompileCall, PrecompileLog } from "./sdk.ts";

const FETCH_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 9 * 1024 * 1024;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/u;
const HEX32 = /^[0-9a-f]{64}$/u;
const DID = /^did:layerx:[0-9a-f]{64}$/u;
const DECIMAL = /^(0|[1-9][0-9]*)$/u;
const CURSOR = /^[0-9a-f]{32}$/u;
const KIND = /^[a-z0-9_]{1,64}$/u;
const ROW_ID = /^(?:explorer:)?([0-9]+)$/u;
const U64_MAX = 18_446_744_073_709_551_615n;
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/u;
const DATA = /^0x(?:[0-9a-fA-F]{2})*$/u;
const HASH = /^0x[0-9a-fA-F]{64}$/u;

export const HISTORY_PAGE_LIMIT = 25;

/** LAYERX_NODE_ENDPOINT uses a node root, default api1; api2 through api14 (except api7) are alternatives. */
export const DEFAULT_NODE_ENDPOINT = "https://api1.mainnet-beta.paxeer.network/";

const NODE_METHODS: ReadonlySet<string> = new Set([
  "px_resolveAccount",
  "px_getAccount",
  "px_getBalances",
  "px_listAssets",
  "px_getNetwork",
  "px_getCapabilities",
  "px_getRouteCatalogue",
  "px_getHistory",
  "px_getUnifiedHistory",
  "px_listHolderRecords",
  "px_getCommit",
  "px_getValidators",
  "px_getReceiptKeys",
  "px_getSequenceBatch",
  "pax_sequencerReceipt",
]);

export class GatewayUnavailableError extends Error {
  constructor(detail: string) {
    super(`The network gateway is unavailable: ${detail}`);
    this.name = "GatewayUnavailableError";
  }
}

export class GatewayRpcError extends Error {
  readonly code: number;
  readonly data: string | undefined;

  constructor(code: number, message: string, data?: string) {
    super(message);
    this.name = "GatewayRpcError";
    this.code = code;
    this.data = data;
  }
}

function gatewayEndpoint(method: string): URL {
  // Registration/funding and hosted operations retain LAYERX_GATEWAY_URL.
  const node = NODE_METHODS.has(method);
  const key = node ? "LAYERX_NODE_ENDPOINT" : "LAYERX_GATEWAY_URL";
  const configured = process.env[key] ?? (node ? DEFAULT_NODE_ENDPOINT : undefined);
  if (configured === undefined) {
    throw new GatewayUnavailableError(`${key} is not set`);
  }
  let endpoint: URL;
  try {
    endpoint = new URL(configured);
  } catch {
    throw new GatewayUnavailableError(`${key} is not a URL`);
  }
  const loopback = endpoint.hostname === "127.0.0.1" || endpoint.hostname === "localhost";
  if (
    (endpoint.protocol !== "https:" && !(loopback && endpoint.protocol === "http:")) ||
    endpoint.username !== "" ||
    endpoint.password !== "" ||
    endpoint.search !== "" ||
    endpoint.hash !== ""
  ) {
    throw new GatewayUnavailableError(`${key} must be HTTPS or loopback HTTP`);
  }
  if (node && endpoint.pathname !== "/") {
    throw new GatewayUnavailableError(`${key} must name the node root without a route suffix`);
  }
  return endpoint;
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

let nextId = 0;

async function responseBody(response: Response, method: string): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new GatewayUnavailableError(`${method} answered no body`);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.byteLength > MAX_RESPONSE_BYTES - length) {
        await reader.cancel();
        throw new GatewayUnavailableError(`${method} answer too large`);
      }
      length += chunk.value.byteLength;
      chunks.push(chunk.value);
    }
  } catch (error) {
    if (error instanceof GatewayUnavailableError) throw error;
    throw new GatewayUnavailableError(`${method} body did not answer`);
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new GatewayUnavailableError(`${method} answered malformed UTF-8`);
  }
}

async function rpc(method: string, params: readonly unknown[]): Promise<unknown> {
  nextId += 1;
  const id = String(nextId);
  let response: Response;
  try {
    response = await fetch(gatewayEndpoint(method), {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof GatewayUnavailableError) {
      throw error;
    }
    throw new GatewayUnavailableError(`${method} did not answer`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new GatewayUnavailableError(`${method} answered HTTP ${String(response.status)}`);
  }
  const body = await responseBody(response, method);
  let document: unknown;
  try {
    document = JSON.parse(body);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new GatewayUnavailableError(`${method} answered malformed JSON`);
    }
    throw error;
  }
  if (!isObject(document) || document.jsonrpc !== "2.0" || document.id !== id) {
    throw new GatewayUnavailableError(`${method} answered a malformed envelope`);
  }
  if ("error" in document) {
    const failure = document.error;
    if (!isObject(failure) || typeof failure.code !== "number" || typeof failure.message !== "string") {
      throw new GatewayUnavailableError(`${method} answered a malformed error`);
    }
    throw new GatewayRpcError(
      failure.code,
      failure.message,
      typeof failure.data === "string" && DATA.test(failure.data) ? failure.data : undefined,
    );
  }
  if (!("result" in document)) {
    throw new GatewayUnavailableError(`${method} answered no result`);
  }
  return document.result;
}

export async function ethCall(
  call: Readonly<{ to: string; data: string; from?: string }>,
  block?: bigint,
): Promise<string> {
  const request = call.from === undefined ? { to: call.to, data: call.data } : { from: call.from, to: call.to, data: call.data };
  const result = await rpc("eth_call", [request, block === undefined ? "latest" : `0x${block.toString(16)}`]);
  if (typeof result !== "string" || !DATA.test(result)) {
    throw new GatewayUnavailableError("eth_call answered malformed data");
  }
  return result;
}

export async function ethBlockNumber(): Promise<bigint> {
  const result = await rpc("eth_blockNumber", []);
  if (typeof result !== "string" || !QUANTITY.test(result)) {
    throw new GatewayUnavailableError("eth_blockNumber answered a malformed quantity");
  }
  return BigInt(result);
}

export interface GatewayLog extends PrecompileLog {
  readonly blockNumber: bigint;
  readonly transactionHash: string;
  readonly logIndex: bigint;
}

export interface GatewayReceipt {
  readonly transactionHash: string;
  readonly blockNumber: bigint;
  readonly status: "success" | "reverted";
  readonly logs: readonly GatewayLog[];
}

function gatewayLog(entry: unknown, method: string): GatewayLog {
  if (
    !isObject(entry) ||
    typeof entry.address !== "string" ||
    !Array.isArray(entry.topics) ||
    typeof entry.data !== "string" ||
    typeof entry.blockNumber !== "string" ||
    !QUANTITY.test(entry.blockNumber) ||
    typeof entry.transactionHash !== "string" ||
    !HASH.test(entry.transactionHash) ||
    typeof entry.logIndex !== "string" ||
    !QUANTITY.test(entry.logIndex)
  ) {
    throw new GatewayUnavailableError(`${method} answered a malformed log`);
  }
  const topics = entry.topics.map((topic: unknown) => {
    if (typeof topic !== "string") {
      throw new GatewayUnavailableError(`${method} answered a malformed topic`);
    }
    return topic;
  });
  return {
    address: entry.address,
    topics,
    data: entry.data,
    blockNumber: BigInt(entry.blockNumber),
    transactionHash: entry.transactionHash,
    logIndex: BigInt(entry.logIndex),
  };
}

export async function ethTransactionReceipt(hash: string): Promise<GatewayReceipt | undefined> {
  if (!HASH.test(hash)) {
    throw new TypeError("eth_getTransactionReceipt takes a 32-byte transaction hash");
  }
  const result = await rpc("eth_getTransactionReceipt", [hash]);
  if (result === null) {
    return undefined;
  }
  if (
    !isObject(result) ||
    typeof result.transactionHash !== "string" ||
    !HASH.test(result.transactionHash) ||
    typeof result.blockNumber !== "string" ||
    !QUANTITY.test(result.blockNumber) ||
    (result.status !== "0x0" && result.status !== "0x1") ||
    !Array.isArray(result.logs)
  ) {
    throw new GatewayUnavailableError("eth_getTransactionReceipt answered a malformed receipt");
  }
  return {
    transactionHash: result.transactionHash,
    blockNumber: BigInt(result.blockNumber),
    status: result.status === "0x1" ? "success" : "reverted",
    logs: result.logs.map((entry: unknown) => gatewayLog(entry, "eth_getTransactionReceipt")),
  };
}

export async function ethGetLogs(
  filter: Readonly<{ address: string; topics: readonly (string | null)[]; fromBlock: bigint; toBlock?: bigint }>,
): Promise<readonly GatewayLog[]> {
  const result = await rpc("eth_getLogs", [
    {
      address: filter.address,
      topics: filter.topics,
      fromBlock: `0x${filter.fromBlock.toString(16)}`,
      toBlock: filter.toBlock === undefined ? "latest" : `0x${filter.toBlock.toString(16)}`,
    },
  ]);
  if (!Array.isArray(result)) {
    throw new GatewayUnavailableError("eth_getLogs answered a malformed list");
  }
  return result.map((entry: unknown) => gatewayLog(entry, "eth_getLogs"));
}

/** The Paxeer X fork surfaces the gateway probes with `eth_getCode`. */
export type ForkSurface = "exchange" | "bridge" | "launchpad";

/** The gateway's typed refusal of a write to a surface whose precompile has no code yet. */
export const SURFACE_UNAVAILABLE_CODE = -32003;

export interface NetworkCapabilities {
  readonly exchange: boolean;
  readonly bridge: boolean;
  readonly launchpad: boolean;
  readonly probedAt: number;
  readonly rpcHeight: bigint;
}

/** `px_getCapabilities`: which fork surfaces the chain answers for, at one Paxeer height. */
export async function pxGetCapabilities(): Promise<NetworkCapabilities> {
  const result = await rpc("px_getCapabilities", []);
  if (
    !isObject(result) ||
    typeof result.exchange !== "boolean" ||
    typeof result.bridge !== "boolean" ||
    typeof result.launchpad !== "boolean" ||
    typeof result.probed_at !== "number" ||
    !Number.isSafeInteger(result.probed_at) ||
    result.probed_at < 0 ||
    typeof result.rpc_height !== "string" ||
    !DECIMAL.test(result.rpc_height)
  ) {
    throw new GatewayUnavailableError("px_getCapabilities answered a malformed document");
  }
  return {
    exchange: result.exchange,
    bridge: result.bridge,
    launchpad: result.launchpad,
    probedAt: result.probed_at,
    rpcHeight: BigInt(result.rpc_height),
  };
}

export type SurfaceCapability = Readonly<{ live: boolean; detail: string | null }>;

/** Whether one surface's writes are open; an unreadable answer keeps the surface read-only and says why. */
export async function surfaceCapability(surface: ForkSurface): Promise<SurfaceCapability> {
  try {
    const capabilities = await pxGetCapabilities();
    return { live: capabilities[surface], detail: null };
  } catch (error) {
    if (error instanceof GatewayUnavailableError || error instanceof GatewayRpcError) {
      return { live: false, detail: error.message };
    }
    throw error;
  }
}

export type PrecompileView = Readonly<Pick<PrecompileCall, "to" | "data">>;

export interface ResolvedAccount {
  readonly evmAddress: string | null;
  readonly layerxDid: string | null;
  readonly layerxAccount: string | null;
  readonly bound: boolean;
}

function optionalMatch(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

export async function pxResolveAccount(account: string): Promise<ResolvedAccount> {
  const result = await rpc("px_resolveAccount", [account]);
  if (!isObject(result) || typeof result.bound !== "boolean") {
    throw new GatewayUnavailableError("px_resolveAccount answered a malformed document");
  }
  return {
    evmAddress: optionalMatch(result.evm_address, /^0x[0-9a-f]{40}$/u),
    layerxDid: optionalMatch(result.layerx_did, DID),
    layerxAccount: optionalMatch(result.layerx_account, HEX32),
    bound: result.bound,
  };
}

export type HistoryChain = "layerx" | "paxeer";

export interface HistoryRow {
  readonly id: string;
  readonly heightOrSeq: bigint;
  readonly chain: HistoryChain;
  readonly kind: string;
  readonly direction: "in" | "out";
  readonly account: string;
  readonly counterparty: string | null;
  readonly asset: string;
  readonly assetSymbol: string | null;
  readonly assetDecimals: number | null;
  readonly amount: bigint;
  readonly txId: string;
  readonly final: boolean;
  readonly side: HistoryChain | null;
  readonly blockHeight: number;
  readonly txIndex: number;
  readonly logIndex: number;
}

export interface HistoryPage {
  readonly items: readonly HistoryRow[];
  readonly nextCursor: string | null;
  readonly indexedHeight: number | null;
  readonly chainHeight: number;
}

export interface HistoryOptions {
  readonly cursor?: string | undefined;
  readonly kind?: string | undefined;
}

function chainOf(value: unknown): HistoryChain {
  if (value !== "layerx" && value !== "paxeer") {
    throw new GatewayUnavailableError("history answered an unknown chain");
  }
  return value;
}

function heightOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new GatewayUnavailableError("history answered a malformed position");
  }
  return value;
}

function decimalOf(value: unknown): bigint {
  if (typeof value !== "string" || !DECIMAL.test(value)) {
    throw new GatewayUnavailableError("history answered a malformed decimal");
  }
  return BigInt(value);
}

function rowIdOf(value: unknown): string {
  const digits = typeof value === "string" ? ROW_ID.exec(value)?.[1] : undefined;
  if (typeof value !== "string" || digits === undefined || BigInt(digits) > U64_MAX) {
    throw new GatewayUnavailableError("history answered a malformed row id");
  }
  return value;
}

function textOf(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) {
    throw new GatewayUnavailableError("history answered malformed text");
  }
  return value;
}

function historyRow(value: unknown, unified: boolean): HistoryRow {
  if (!isObject(value)) {
    throw new GatewayUnavailableError("history answered a malformed row");
  }
  const direction = value.direction;
  if (direction !== "in" && direction !== "out") {
    throw new GatewayUnavailableError("history answered an unknown direction");
  }
  if (typeof value.final !== "boolean" || typeof value.kind !== "string" || !KIND.test(value.kind)) {
    throw new GatewayUnavailableError("history answered a malformed row");
  }
  const metadata = isObject(value.asset_metadata) ? value.asset_metadata : null;
  const decimals = metadata?.decimals;
  return {
    id: rowIdOf(value.id),
    heightOrSeq: decimalOf(value.height_or_seq),
    chain: chainOf(value.chain),
    kind: value.kind,
    direction,
    account: textOf(value.account),
    counterparty: value.counterparty === null ? null : textOf(value.counterparty),
    asset: textOf(value.asset),
    assetSymbol: typeof metadata?.symbol === "string" ? metadata.symbol : null,
    assetDecimals:
      typeof decimals === "number" && Number.isSafeInteger(decimals) && decimals >= 0 && decimals <= 255
        ? decimals
        : null,
    amount: decimalOf(value.amount),
    txId: textOf(value.tx_id),
    final: value.final,
    side: unified ? chainOf(value.side) : null,
    blockHeight: heightOf(value.blockHeight),
    txIndex: heightOf(value.txIndex),
    logIndex: heightOf(value.logIndex),
  };
}

function historyPage(value: unknown, unified: boolean): HistoryPage {
  if (!isObject(value) || !Array.isArray(value.items)) {
    throw new GatewayUnavailableError("history answered a malformed page");
  }
  const cursor = value.next_cursor;
  if (cursor !== null && (typeof cursor !== "string" || !CURSOR.test(cursor))) {
    throw new GatewayUnavailableError("history answered a malformed cursor");
  }
  return {
    items: value.items.map((row: unknown) => historyRow(row, unified)),
    nextCursor: cursor,
    indexedHeight: value.indexedHeight === null ? null : heightOf(value.indexedHeight),
    chainHeight: heightOf(value.chainHeight),
  };
}

function historyParams(account: string, options: HistoryOptions): readonly unknown[] {
  const cursor = options.cursor !== undefined && CURSOR.test(options.cursor) ? options.cursor : null;
  const kind = options.kind !== undefined && KIND.test(options.kind) ? options.kind : null;
  return [account, cursor, HISTORY_PAGE_LIMIT, kind];
}

/** `px_getHistory`: the indexed history of one EVM address or the address a `did:layerx` DID is bound to. */
export async function paxeerHistory(account: string, options: HistoryOptions = {}): Promise<HistoryPage> {
  const lowered = account.trim().toLowerCase();
  if (!EVM_ADDRESS.test(lowered) && !DID.test(lowered)) {
    throw new GatewayUnavailableError("px_getHistory takes an EVM address or a did:layerx DID");
  }
  return historyPage(await rpc("px_getHistory", historyParams(lowered, options)), false);
}

/** `px_getUnifiedHistory`: the history of the one EVM address a unified account resolves to. */
export async function unifiedHistory(account: string, options: HistoryOptions = {}): Promise<HistoryPage> {
  const lowered = account.trim().toLowerCase();
  if (!EVM_ADDRESS.test(lowered) && !DID.test(lowered)) {
    throw new GatewayUnavailableError("px_getUnifiedHistory takes an EVM address or a did:layerx DID");
  }
  return historyPage(await rpc("px_getUnifiedHistory", historyParams(lowered, options)), true);
}
