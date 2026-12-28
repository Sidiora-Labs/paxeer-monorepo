/* ══════════════════════════════════════════════════════════════════════
   Error classifier

   Takes ANY thrown thing — a wagmi/viem error, a fetch Response, an
   AbortError, a string, undefined, an object literal, a class instance
   — and returns a `UserFacingError` ready to render. Never throws.

   Order of pattern matching matters: more specific patterns must come
   before more general ones. The classifier returns the first match;
   the catch-all is `UNKNOWN`.
   ══════════════════════════════════════════════════════════════════════ */

import { decodeErrorResult, isHex, type Hex } from "viem";

import { FetchPolicyError } from "../net/fetch";
import {
  networkTookNothing,
  walletSpendRefusal,
  SubmissionPreflightError,
  WalletSendTimeoutError,
} from "./submission";
import { PerpsPrecompileABI } from "../network/abi/PerpsPrecompile";
import {
  pecorAbi,
  pecorOrdersAbi,
  pecorQuoterAbi,
  pecorStopOrdersAbi,
  pecorVaultAbi,
} from "../network/spot_abi/index";
import { ERROR_CATALOG, getCatalogEntry } from "./catalog";
import type { ErrorCode, ErrorContext, UserFacingError } from "./types";

/* ── helpers ────────────────────────────────────────────────────── */

function asString(v: unknown): string {
  if (typeof v === "string") return v;
  if (v == null) return "";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.message === "string") return o.message;
    if (typeof o.shortMessage === "string") return o.shortMessage;
    if (typeof o.reason === "string") return o.reason;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

function getErrorName(v: unknown): string {
  if (v && typeof v === "object") {
    const n = (v as { name?: unknown }).name;
    if (typeof n === "string") return n;
  }
  return "";
}

function getStatusCode(v: unknown): number | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.status === "number") return o.status;
  if (typeof o.statusCode === "number") return o.statusCode;
  // viem RPC errors carry `code` for JSON-RPC error codes (negative ints)
  // and `details.status` sometimes; we keep the JSON-RPC code separate
  // because it overlaps with HTTP status codes.
  return null;
}

function getRpcCode(v: unknown): number | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.code === "number") return o.code;
  if (
    o.cause &&
    typeof o.cause === "object" &&
    typeof (o.cause as Record<string, unknown>).code === "number"
  ) {
    return (o.cause as Record<string, unknown>).code as number;
  }
  return null;
}

function joinFingerprint(
  parts: Array<string | number | undefined | null>,
): string[] {
  return parts
    .filter((p): p is string | number => p != null && p !== "")
    .map(String);
}

/* ── pattern matchers ───────────────────────────────────────────── */

interface MatchInput {
  raw: unknown;
  message: string;
  lower: string;
  name: string;
  status: number | null;
  rpcCode: number | null;
}

function hasTransactionHash(raw: unknown): boolean {
  let node: unknown = raw;
  for (let depth = 0; depth < 8 && node && typeof node === "object"; depth++) {
    const value = node as Record<string, unknown>;
    if (
      typeof value.hash === "string" ||
      typeof value.transactionHash === "string"
    )
      return true;
    node = value.cause;
  }
  return false;
}

function transactionHashFromMessage(message: string): string | null {
  const match = message.match(/\bhash\s*:\s*(0x[0-9a-fA-F]{64})\b/i);
  return match?.[1] ?? null;
}

function transactionHashFromCause(raw: unknown): string | null {
  let node: unknown = raw;
  for (let depth = 0; depth < 8 && node && typeof node === "object"; depth++) {
    const value = node as Record<string, unknown>;
    const hash = value.hash ?? value.transactionHash;
    if (typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash))
      return hash;
    node = value.cause;
  }
  return null;
}

type Matcher = (i: MatchInput) => ErrorCode | null;

const matchers: Matcher[] = [
  ({ raw }) => (networkTookNothing(raw) ? "RPC_NOT_SENT" : null),
  ({ raw }) => {
    if (!(raw instanceof FetchPolicyError)) return null;
    switch (raw.kind) {
      case "timeout":
        return "API_TIMEOUT";
      case "abort":
        return "RUNTIME_ABORTED";
      case "network":
        return "API_OFFLINE";
      default:
        return null;
    }
  },
  // Explicit user cancellation remains benign. AbortError from a generic read
  // is runtime cancellation, while submission preflight marks its own timeout.
  ({ name, lower }) => {
    if (lower.includes("aborted") && lower.includes("user"))
      return "RUNTIME_ABORTED";
    if (lower === "the user aborted a request.") {
      return "RUNTIME_ABORTED";
    }
    return null;
  },

  ({ raw }) => {
    if (raw instanceof SubmissionPreflightError)
      return "RPC_SUBMISSION_TIMEOUT";
    if (raw instanceof WalletSendTimeoutError) return "WALLET_TIMEOUT";
    return null;
  },

  // Wallet / signing
  ({ raw, lower, name, rpcCode }) => {
    if (name === "UserRejectedRequestError" || rpcCode === 4001)
      return "WALLET_USER_REJECTED";
    if (lower.includes("user rejected") || lower.includes("user denied")) {
      return "WALLET_USER_REJECTED";
    }
    if (
      raw &&
      typeof raw === "object" &&
      (raw as { code?: unknown }).code === "ACTION_REJECTED"
    ) {
      return "WALLET_USER_REJECTED";
    }
    return null;
  },

  // A transaction receipt timeout is unambiguous once its hash is known.
  ({ raw, lower }) => {
    if (hasTransactionHash(raw) || transactionHashFromMessage(lower))
      if (/timed? ?out|timeout|not confirmed|still pending/.test(lower))
        return "RPC_TX_TIMEOUT";
    return null;
  },
  // Keep generic transport errors useful without claiming that no transaction
  // was sent. Only SubmissionPreflightError owns that copy.
  ({ lower, name }) => {
    const transportFailure =
      /timed? ?out|timeout|aborted|connection (?:failed|lost)|econnreset|socket hang up/i.test(
        lower,
      );
    if (name === "AbortError") return "RUNTIME_ABORTED";
    if (transportFailure) return "RPC_DISCONNECTED";
    return null;
  },
  ({ name, lower }) => {
    if (name === "ChainMismatchError" || name === "SwitchChainError")
      return "WALLET_WRONG_NETWORK";
    if (
      lower.includes("wrong network") ||
      lower.includes("unsupported chain")
    ) {
      return "WALLET_WRONG_NETWORK";
    }
    if (lower.includes("does not match the target chain"))
      return "WALLET_WRONG_NETWORK";
    return null;
  },
  ({ name, lower }) => {
    if (
      name === "ProviderDisconnectedError" ||
      name === "ConnectorNotFoundError"
    ) {
      return "WALLET_PROVIDER_UNAVAILABLE";
    }
    if (lower.includes("no wallet") || lower.includes("provider not found")) {
      return "WALLET_PROVIDER_UNAVAILABLE";
    }
    if (lower.includes("not connected") && lower.includes("wallet")) {
      return "WALLET_NOT_CONNECTED";
    }
    return null;
  },
  ({ lower }) => {
    if (
      lower.includes("insufficient funds") ||
      lower.includes("insufficient balance")
    ) {
      return "WALLET_INSUFFICIENT_FUNDS";
    }
    return null;
  },
  ({ lower }) => {
    // Embedded wallet API (connect.paxportwallet.com) 5xx. viem wraps
    // the PaxeerWalletError in ContractFunctionExecutionError, which
    // the revert rule below would mislabel "Transaction reverted" —
    // nothing reached the chain, so match the SDK's message first.
    if (
      lower.includes("paxeerwalleterror") ||
      /request failed: 5\d\d/.test(lower)
    ) {
      return "WALLET_PROVIDER_UNAVAILABLE";
    }
    return null;
  },

  // RPC / on-chain
  ({ raw, name, lower }) => {
    if (
      decodePrecompileError(raw) &&
      (name === "ContractFunctionRevertedError" ||
        name === "ContractFunctionExecutionError")
    ) {
      return "RPC_REVERT";
    }
    if (decodePrecompileError(raw) && lower.includes("execution reverted")) {
      return "RPC_REVERT";
    }
    // waitForTx throws "Transaction reverted (hash: 0x…)" on a
    // reverted receipt — without this it falls through to UNKNOWN.
    if (lower.includes("transaction reverted")) return "RPC_REVERT";
    // CALL_EXCEPTION is ethers
    return null;
  },
  ({ name, lower }) => {
    if (name === "EstimateGasExecutionError")
      return "RPC_GAS_ESTIMATION_FAILED";
    if (
      lower.includes("gas required exceeds") ||
      lower.includes("cannot estimate gas")
    ) {
      return "RPC_GAS_ESTIMATION_FAILED";
    }
    return null;
  },
  ({ lower }) => {
    if (lower.includes("nonce too low")) return "RPC_NONCE_TOO_LOW";
    if (lower.includes("replacement transaction underpriced"))
      return "RPC_REPLACEMENT_UNDERPRICED";
    if (
      lower.includes("transaction was not mined") ||
      lower.includes("transaction timed out")
    ) {
      return "RPC_TX_TIMEOUT";
    }
    return null;
  },
  ({ rpcCode, lower }) => {
    // -32005 / 429 mean rate limited from many JSON-RPC providers
    if (rpcCode === -32005) return "RPC_RATE_LIMITED";
    if (lower.includes("rate limit") && lower.includes("rpc"))
      return "RPC_RATE_LIMITED";
    if (
      lower.includes("could not coalesce") ||
      lower.includes("connection failed")
    ) {
      return "RPC_DISCONNECTED";
    }
    return null;
  },

  // HTTP / API
  ({ status, lower }) => {
    if (status === 408 || lower.includes("request timeout"))
      return "API_TIMEOUT";
    if (status === 401) return "API_UNAUTHORIZED";
    if (status === 403) return "API_FORBIDDEN";
    if (status === 404) return "API_NOT_FOUND";
    if (status === 429) return "API_RATE_LIMITED";
    if (status === 502 || status === 504) return "API_BAD_GATEWAY";
    if (status === 503) return "API_OFFLINE";
    if (status && status >= 500) return "API_SERVER_ERROR";
    if (status === 400 || status === 422) return "API_BAD_REQUEST";
    return null;
  },
  ({ name, lower }) => {
    if (name === "TypeError" && lower.includes("failed to fetch"))
      return "API_OFFLINE";
    if (lower.includes("networkerror when attempting to fetch"))
      return "API_OFFLINE";
    if (lower.includes("load failed") && lower.includes("network"))
      return "API_OFFLINE";
    return null;
  },
  ({ name, lower }) => {
    if (name === "ZodError" || lower.includes("invalid response shape"))
      return "API_PAYLOAD_INVALID";
    if (lower.includes("unexpected token") && lower.includes("json"))
      return "API_PAYLOAD_INVALID";
    return null;
  },

  // WebSocket
  ({ lower }) => {
    if (lower.includes("websocket") && lower.includes("close"))
      return "WS_DISCONNECTED";
    if (lower.includes("websocket") && lower.includes("fail"))
      return "WS_CONNECT_FAILED";
    if (lower.includes("connection lost") || lower.includes("ws closed"))
      return "WS_DISCONNECTED";
    return null;
  },

  // App / runtime
  ({ name, lower }) => {
    if (name === "ChunkLoadError") return "RUNTIME_CHUNK_LOAD";
    if (lower.includes("loading chunk") && lower.includes("failed"))
      return "RUNTIME_CHUNK_LOAD";
    return null;
  },
  ({ name, lower }) => {
    if (name === "QuotaExceededError") return "RUNTIME_QUOTA_EXCEEDED";
    if (lower.includes("quota") && lower.includes("exceed"))
      return "RUNTIME_QUOTA_EXCEEDED";
    if (name === "NotAllowedError" || lower.includes("permission denied")) {
      return "RUNTIME_PERMISSION_DENIED";
    }
    if (
      lower.includes("hydration") &&
      (lower.includes("mismatch") || lower.includes("failed"))
    ) {
      return "RUNTIME_HYDRATION";
    }
    return null;
  },

  // Trade / position lifecycle (string-matched against contract revert reasons)
  ({ lower }) => {
    if (lower.includes("slippage")) return "TRADE_SLIPPAGE_EXCEEDED";
    if (lower.includes("market halted") || lower.includes("market paused")) {
      return "TRADE_MARKET_HALTED";
    }
    if (
      lower.includes("insufficient liquidity") ||
      lower.includes("not enough liquidity")
    ) {
      return "TRADE_INSUFFICIENT_LIQUIDITY";
    }
    if (
      lower.includes("liquidatable") ||
      lower.includes("undercollateralized")
    ) {
      return "TRADE_POSITION_LIQUIDATABLE";
    }
    if (
      lower.includes("invalid trigger") ||
      lower.includes("invalid tp") ||
      lower.includes("invalid sl")
    ) {
      return "TRADE_TP_SL_INVALID";
    }
    return null;
  },
];

/* ── precompile custom errors ───────────────────────────────────── */

const PRECOMPILE_ABI = [
  ...PerpsPrecompileABI,
  ...pecorAbi,
  ...pecorOrdersAbi,
  ...pecorStopOrdersAbi,
  ...pecorQuoterAbi,
  ...pecorVaultAbi,
] as const;

export type PrecompileErrorName = Extract<
  (typeof PRECOMPILE_ABI)[number],
  { type: "error" }
>["name"];

export interface PrecompileErrorEntry {
  code: ErrorCode;
  /** Replaces the catalog message; otherwise use the safe catalog description. */
  message?: string;
}

const SLIPPAGE: PrecompileErrorEntry = { code: "TRADE_SLIPPAGE_EXCEEDED" };
const LIQUIDITY: PrecompileErrorEntry = {
  code: "TRADE_INSUFFICIENT_LIQUIDITY",
};
const TP_SL: PrecompileErrorEntry = { code: "TRADE_TP_SL_INVALID" };
const MARGIN: PrecompileErrorEntry = {
  code: "TRADE_POSITION_LIQUIDATABLE",
  message:
    "The funds provided do not cover this order at the current price. Add collateral or reduce the size.",
};
const PRECISION: PrecompileErrorEntry = { code: "VALIDATION_PRECISION" };
const TICK_SIZE: PrecompileErrorEntry = {
  code: "VALIDATION_PRECISION",
  message: "The price must follow this market's price step.",
};
const ABOVE_MAX: PrecompileErrorEntry = { code: "VALIDATION_ABOVE_MAX" };
const BELOW_MIN: PrecompileErrorEntry = { code: "VALIDATION_BELOW_MIN" };
const HALTED: PrecompileErrorEntry = { code: "TRADE_MARKET_HALTED" };
const REVERT: PrecompileErrorEntry = { code: "RPC_REVERT" };
const DEADLINE: PrecompileErrorEntry = {
  code: "RPC_REVERT",
  message: "The transaction deadline passed before it was executed.",
};
const STALE_PRICE: PrecompileErrorEntry = {
  code: "RPC_REVERT",
  message:
    "The price feed for this market is stale, so the contract refused the trade.",
};
const INPUT: PrecompileErrorEntry = {
  code: "RPC_REVERT",
  message:
    "The contract rejected the token or amount given for this transaction.",
};

/**
 * Application code of every custom error the perps (0x1015) and spot
 * (0x1021-0x1025) precompiles revert with (contracts/application.md#errors).
 * Keyed by the ABI error names, so an error added to an ABI without an
 * entry here fails the type check.
 */
export const PRECOMPILE_ERROR_CODES: Readonly<
  Record<PrecompileErrorName, PrecompileErrorEntry>
> = {
  // ── Perpetuals, contracts/perps.md section 19 ──────────────────────
  PerpsInvalidParams: REVERT,
  PerpsUnknownMarket: {
    code: "RPC_REVERT",
    message: "This market is not available for trading.",
  },
  PerpsMarketDisabled: HALTED,
  PerpsPriceStale: STALE_PRICE,
  PerpsZeroAmount: INPUT,
  PerpsUnsupportedCollateral: INPUT,
  PerpsInsufficientCollateral: REVERT,
  PerpsInsufficientMargin: MARGIN,
  PerpsLeverageTooHigh: {
    code: "VALIDATION_ABOVE_MAX",
    message: "The leverage is above this market's limit.",
  },
  PerpsTickSize: TICK_SIZE,
  PerpsLotSize: {
    code: "VALIDATION_BELOW_MIN",
    message: "This order is too small for this market. Enter a larger amount.",
  },
  PerpsMinOrderValue: {
    code: "VALIDATION_BELOW_MIN",
    message: "This order is too small for this market. Enter a larger amount.",
  },
  PerpsMaxOrderValue: {
    code: "VALIDATION_ABOVE_MAX",
    message: "This order is too large for this market. Enter a smaller amount.",
  },
  PerpsOpenInterestCap: REVERT,
  PerpsInvalidTimeInForce: REVERT,
  PerpsInvalidOrderType: REVERT,
  PerpsPostOnlyWouldCross: REVERT,
  PerpsFokNotFilled: REVERT,
  PerpsNoLiquidity: LIQUIDITY,
  PerpsSlippageExceeded: SLIPPAGE,
  PerpsDeadlineExpired: DEADLINE,
  PerpsReduceOnlyViolation: REVERT,
  PerpsDuplicateCloid: REVERT,
  PerpsUnknownOrder: REVERT,
  PerpsNotOrderHolder: REVERT,
  PerpsUnknownPosition: REVERT,
  PerpsNotPositionHolder: REVERT,
  PerpsInvalidTriggerPrice: TP_SL,
  PerpsTriggerNotReached: REVERT,
  PerpsTooManyOpenOrders: REVERT,
  PerpsCrossMarginOnly: REVERT,
  PerpsNotLiquidatable: REVERT,
  PerpsLiquidationCooldown: REVERT,
  PerpsUnauthorized: REVERT,
  PerpsStaticCall: REVERT,
  PerpsDelegatecall: REVERT,
  PerpsOverflow: REVERT,
  PerpsInvalidGenesis: REVERT,
  PerpsCloseSizeExceedsPosition: REVERT,
  PerpsSelfTransfer: REVERT,
  PerpsZeroAddress: REVERT,
  PerpsNoAccount: REVERT,
  PerpsTokenTransferFailed: REVERT,
  PerpsPaused: REVERT,

  // ── Spot, contracts/spot.md#errors ─────────────────────────────────
  InsufficientOutput: SLIPPAGE,
  ExcessiveInput: SLIPPAGE,
  PriceAboveTarget: SLIPPAGE,
  PriceBelowTarget: SLIPPAGE,
  PriceAboveLimit: SLIPPAGE,
  PriceBelowLimit: SLIPPAGE,
  PriceAboveTrigger: SLIPPAGE,
  InsufficientLiquidity: LIQUIDITY,
  LimitMustBeAboveStopBuy: TP_SL,
  LimitMustBeBelowStopSell: TP_SL,
  Expired: DEADLINE,
  StalePrice: STALE_PRICE,
  SameToken: INPUT,
  ZeroAmount: INPUT,
  UnsupportedTransfer: INPUT,
  UnsupportedInputTransfer: INPUT,
  NativeTransferFailed: REVERT,
  MulticallFailed: REVERT,
  UseWethDeposit: REVERT,
  UseWethWithdraw: REVERT,
  WethOnly: REVERT,
  CannotCancel: REVERT,
  EnforcedPause: REVERT,
  ExpectedPause: REVERT,
  FeeExceedsMax: REVERT,
  InvalidArrayLength: REVERT,
  InvalidExpiry: REVERT,
  InvalidOracle: REVERT,
  InvalidPrice: REVERT,
  InvalidPrices: REVERT,
  InvalidTWAPPeriod: REVERT,
  InvalidVault: REVERT,
  NoFeesToCollect: REVERT,
  NotAStablecoin: REVERT,
  NotActivated: REVERT,
  NotAuthorized: REVERT,
  NotFeeCollector: REVERT,
  NotOrderOwner: REVERT,
  NotPending: REVERT,
  OrderBelowMinimumNotional: REVERT,
  OrderExpired: REVERT,
  OrderNotPending: REVERT,
  OwnableInvalidOwner: REVERT,
  OwnableUnauthorizedAccount: REVERT,
  ReentrancyGuardReentrantCall: REVERT,
  SafeERC20FailedOperation: REVERT,
  TokenIsStablecoin: REVERT,
  TokenNotRegistered: REVERT,
  TokenPaused: HALTED,
  TooManyActiveOrders: REVERT,
  TwapWindowInvalid: REVERT,
};

interface DecodedPrecompileError {
  name: PrecompileErrorName;
  entry: PrecompileErrorEntry;
}

/** Bound on the cause chain walk; viem nests a revert at most a few levels deep. */
const MAX_CAUSE_DEPTH = 8;

function revertDataCandidates(node: Record<string, unknown>): unknown[] {
  const data = node.data;
  const nested =
    data && typeof data === "object"
      ? (data as Record<string, unknown>).data
      : undefined;
  return [node.raw, data, nested];
}

function decodePrecompileData(data: Hex): DecodedPrecompileError | null {
  let errorName: string;
  try {
    ({ errorName } = decodeErrorResult({ abi: PRECOMPILE_ABI, data }));
  } catch {
    return null;
  }
  if (!Object.hasOwn(PRECOMPILE_ERROR_CODES, errorName)) return null;
  const name = errorName as PrecompileErrorName;
  return { name, entry: PRECOMPILE_ERROR_CODES[name] };
}

/**
 * Finds the first revert data in the thrown value or its cause chain
 * that decodes to a precompile custom error. Undecodable data returns
 * null so the string rules keep their RPC_REVERT path.
 */
function decodePrecompileError(raw: unknown): DecodedPrecompileError | null {
  let node: unknown = raw;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
    if (!node || typeof node !== "object") return null;
    const o = node as Record<string, unknown>;
    // Some providers decode the revert and omit the original bytes.
    const decodedName = (o.data as { errorName?: unknown } | null)?.errorName;
    if (
      typeof decodedName === "string" &&
      Object.hasOwn(PRECOMPILE_ERROR_CODES, decodedName)
    ) {
      const name = decodedName as PrecompileErrorName;
      return { name, entry: PRECOMPILE_ERROR_CODES[name] };
    }
    for (const candidate of revertDataCandidates(o)) {
      if (typeof candidate === "string" && isHex(candidate)) {
        const decoded = decodePrecompileData(candidate);
        if (decoded) return decoded;
      }
    }
    node = o.cause;
  }
  return null;
}

/** Return the decoded contract error name when revert data identifies one. */
export function precompileErrorName(raw: unknown): PrecompileErrorName | null {
  return decodePrecompileError(raw)?.name ?? null;
}

/* ── public API ─────────────────────────────────────────────────── */

/**
 * Classify any thrown thing into a `UserFacingError`. Never throws.
 *
 * @param raw   The thing that was thrown.
 * @param ctx   Optional context tag — passed through unchanged.
 */
export function classifyError(
  raw: unknown,
  ctx?: ErrorContext,
): UserFacingError {
  const refusal = walletSpendRefusal(raw);
  if (refusal) {
    return {
      ...makeError("WALLET_SPEND_REFUSED", ctx, refusal),
      message: refusal.message,
    };
  }
  if (isUserFacingError(raw)) {
    if (ctx === undefined || ctx === raw.context) return raw;
    return {
      ...raw,
      context: ctx,
      fingerprint: joinFingerprint([raw.code, ctx]),
    };
  }
  const message = asString(raw);
  const lower = message.toLowerCase();
  const name = getErrorName(raw);
  const status = getStatusCode(raw);
  const rpcCode = getRpcCode(raw);

  const precompile = decodePrecompileError(raw);
  if (precompile) {
    const { code } = precompile.entry;
    const entry = getCatalogEntry(code);
    const reason = precompile.entry.message ?? entry.message;
    const retryHint =
      precompile.name === "PerpsSlippageExceeded"
        ? ` ${entry.suggestedFix}`
        : "";
    const message =
      getErrorName(raw) === "TransactionRevertedError"
        ? `It was sent and refused in the block, so nothing changed. ${reason}${retryHint}`
        : reason;
    return {
      ...entry,
      message,
      context: ctx,
      cause: raw,
      fingerprint: joinFingerprint([code, ctx, precompile.name]),
    };
  }

  if (getErrorName(raw) === "TransactionRevertedError") {
    const causeMessage = asString((raw as { cause?: unknown }).cause);
    const entry = getCatalogEntry("RPC_REVERT");
    return {
      ...entry,
      message: `It was sent and refused in the block, so nothing changed. ${
        /ran out of gas/i.test(causeMessage)
          ? "The transaction ran out of gas."
          : entry.message
      }`,
      context: ctx,
      cause: raw,
      fingerprint: joinFingerprint([
        "RPC_REVERT",
        ctx,
        "TransactionRevertedError",
      ]),
    };
  }

  let code: ErrorCode = "UNKNOWN";
  for (const m of matchers) {
    const r = m({ raw, message, lower, name, status, rpcCode });
    if (r) {
      code = r;
      break;
    }
  }

  const entry = getCatalogEntry(code);
  const txHash =
    code === "RPC_TX_TIMEOUT"
      ? (transactionHashFromCause(raw) ?? transactionHashFromMessage(message))
      : null;
  return {
    ...entry,
    ...(txHash
      ? {
          message: `${entry.message} Transaction hash: ${txHash}`,
        }
      : {}),
    context: ctx,
    cause: raw,
    fingerprint: joinFingerprint([code, ctx, name, status]),
  };
}

/**
 * Build a `UserFacingError` directly from a catalog code — useful
 * when a UI component knows exactly what's wrong (e.g. validation).
 */
export function makeError(
  code: ErrorCode,
  ctx?: ErrorContext,
  cause?: unknown,
): UserFacingError {
  const entry = ERROR_CATALOG[code];
  return {
    ...entry,
    context: ctx,
    cause,
    fingerprint: joinFingerprint([code, ctx]),
  };
}

/**
 * Type guard so callers can detect already-classified errors and
 * avoid re-classifying them.
 */
export function isUserFacingError(v: unknown): v is UserFacingError {
  if (!v || typeof v !== "object") return false;
  const error = v as Record<string, unknown>;
  return (
    typeof error.code === "string" &&
    Object.hasOwn(ERROR_CATALOG, error.code) &&
    typeof error.title === "string" &&
    typeof error.message === "string" &&
    (error.suggestedFix === null || typeof error.suggestedFix === "string") &&
    (error.severity === "info" ||
      error.severity === "warning" ||
      error.severity === "error" ||
      error.severity === "fatal") &&
    typeof error.isReportable === "boolean" &&
    typeof error.isRetryable === "boolean" &&
    (error.context === undefined || typeof error.context === "string") &&
    (error.fingerprint === undefined ||
      (Array.isArray(error.fingerprint) &&
        error.fingerprint.every((part) => typeof part === "string")))
  );
}

/** Keep diagnostic text in the cause, never in a toast or form field. */
export function errorMessageForDisplay(raw: unknown): string {
  if (
    raw instanceof Error &&
    (raw.name === "NativePositionError" || raw.name === "TPSLValidationError")
  ) {
    return raw.message;
  }
  return classifyError(raw).message;
}

export function isInvalidTriggerPrice(raw: unknown): boolean {
  const decoded = decodePrecompileError(raw);
  if (decoded) return decoded.name === "PerpsInvalidTriggerPrice";
  let node = raw;
  for (let depth = 0; node && depth < MAX_CAUSE_DEPTH; depth++) {
    if (/\bPerpsInvalidTriggerPrice\b/.test(asString(node))) return true;
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}
