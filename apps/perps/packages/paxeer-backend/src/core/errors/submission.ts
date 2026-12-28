import { HttpRequestError, TimeoutError } from "viem";
import { WalletSpendRefusal } from "../wallet/embedded/sdk/types";

/** viem wraps wallet errors in RPC and contract execution errors. */
export function walletSpendRefusal(error: unknown) {
  for (let depth = 0; depth < 12 && error instanceof Error; depth++) {
    if (error instanceof WalletSpendRefusal) return error;
    error = error.cause;
  }
}

/** Errors whose phase is known by the submission pipeline. */
export class SubmissionPreflightError extends Error {
  readonly submissionPhase = "preflight" as const;
  readonly submissionKind = "transport" as const;

  constructor(
    readonly operation: "simulation" | "gas" | "fees",
    readonly cause: unknown,
    message = `Submission ${operation} could not reach an RPC endpoint`,
  ) {
    super(message, { cause });
    this.name = "SubmissionPreflightError";
  }
}

export class WalletSendTimeoutError extends Error {
  readonly submissionPhase = "wallet-send" as const;
  readonly walletSendMayHaveSucceeded = true as const;

  constructor(readonly cause: unknown) {
    super(
      "The wallet request timed out after the transaction may have been sent",
      {
        cause,
      },
    );
    this.name = "WalletSendTimeoutError";
  }
}

/**
 * Transport failures are safe to retry on another preflight endpoint. Walk
 * viem's cause chain because fallback and wallet adapters wrap these errors.
 */
export function isSubmissionTransportError(raw: unknown): boolean {
  let current: unknown = raw;
  for (let depth = 0; depth < 12 && current; depth++) {
    const name = current instanceof Error ? current.name : "";
    if (current instanceof TimeoutError || name === "TimeoutError") return true;
    if (current instanceof HttpRequestError || name === "HttpRequestError") {
      const status = (current as { status?: unknown }).status;
      return (
        status === undefined ||
        status === 429 ||
        (typeof status === "number" && status >= 500)
      );
    }
    if (typeof current !== "object") return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Marks an error raised before the wallet was asked; the error itself stays as it was. */
export function markNotSent(error: unknown): unknown {
  if (error instanceof Error && !("submissionPhase" in error))
    Object.assign(error, { submissionPhase: "preflight" });
  return error;
}

/**
 * The node answers "no block is open" only when it did not take the
 * transaction. Wallets hand that text on in different fields. An error that
 * names a transaction hash is never read this way.
 */
export function networkTookNothing(raw: unknown): boolean {
  const seen = new Set<unknown>();
  let refused = false;
  let hash = false;
  const walk = (value: unknown, depth: number) => {
    if (typeof value === "string") {
      if (/no block is open/i.test(value)) refused = true;
      if (/\bhash["'\s]*:\s*["']?0x[0-9a-f]{64}\b/i.test(value)) hash = true;
      return;
    }
    if (!value || typeof value !== "object" || depth > 11 || seen.has(value))
      return;
    seen.add(value);
    const node = value as Record<string, unknown>;
    for (const own of [node.hash, node.transactionHash])
      if (typeof own === "string" && /^0x[0-9a-f]{64}$/i.test(own)) hash = true;
    for (const key of [
      "message",
      "shortMessage",
      "details",
      "reason",
      "data",
      "originalError",
      "error",
      "cause",
    ])
      walk(node[key], depth + 1);
  };
  walk(raw, 0);
  return refused && !hash;
}
