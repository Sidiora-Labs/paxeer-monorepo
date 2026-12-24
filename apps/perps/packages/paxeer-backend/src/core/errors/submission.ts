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
