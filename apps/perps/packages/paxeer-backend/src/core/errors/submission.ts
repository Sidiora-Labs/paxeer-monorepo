import { HttpRequestError, TimeoutError } from "viem";

/** Errors whose phase is known by the submission pipeline. */
export class SubmissionPreflightError extends Error {
  readonly submissionPhase = "preflight" as const;
  readonly submissionKind = "transport" as const;

  constructor(
    readonly operation: "simulation" | "gas" | "fees",
    readonly cause: unknown,
  ) {
    super(`Submission ${operation} could not reach an RPC endpoint`, {
      cause,
    });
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
