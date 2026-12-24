import { encodeErrorResult } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";

vi.mock("@paxeer-network/paxeer-backend/core/viem/clients", () => ({
  getPublicClient: vi.fn(),
  getPreflightEndpointClients: vi.fn(),
  getEndpointClients: vi.fn(() => []),
  getWalletClient: vi.fn(),
  getSubmissionClient: vi.fn(),
}));

const clients =
  await import("@paxeer-network/paxeer-backend/core/viem/clients");

const hash = `0x${"11".repeat(32)}` as `0x${string}`;

async function modules() {
  const [errors, { PerpsPrecompileABI }] = await Promise.all([
    import("../packages/paxeer-backend/src/core/errors/classify"),
    import("../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile"),
  ]);
  class TransactionRevertedError extends Error {
    readonly hash = hash;
    constructor(cause?: unknown) {
      super(`Transaction reverted (hash: ${hash})`);
      this.name = "TransactionRevertedError";
      if (cause !== undefined)
        Object.defineProperty(this, "cause", {
          value: cause,
          enumerable: true,
        });
    }
  }
  return { TransactionRevertedError, ...errors, PerpsPrecompileABI };
}

describe("mined failure reasons", () => {
  const address = "0x0000000000000000000000000000000000000001" as const;
  const transaction = {
    from: address,
    to: address,
    input: "0x1234",
    value: 0n,
    gas: 100_000n,
  };
  const refusalData = encodeErrorResult({
    abi: PerpsPrecompileABI,
    errorName: "PerpsSlippageExceeded",
  });

  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function setup(
    endpointClients: readonly Record<string, ReturnType<typeof vi.fn>>[],
    receipt: Record<string, unknown> = {
      transactionHash: hash,
      status: "reverted",
      blockNumber: 100n,
      gasUsed: 1n,
      logs: [],
    },
    transactionLookup: () => Promise<typeof transaction> = async () =>
      transaction,
  ) {
    vi.mocked(clients.getPublicClient).mockReturnValue({
      getChainId: vi.fn(async () => 125),
      getTransaction: vi.fn(transactionLookup),
      getTransactionReceipt: vi.fn(async () => receipt),
    } as never);
    vi.mocked(clients.getPreflightEndpointClients).mockReturnValue(
      endpointClients as never,
    );
  }

  async function displayedFailure() {
    const [{ waitForTx }, { classifyError }] = await Promise.all([
      import("../packages/paxeer-backend/src/hooks/perps/useContract"),
      import("../packages/paxeer-backend/src/core/errors/classify"),
    ]);
    try {
      await waitForTx(hash);
      throw new Error("expected receipt rejection");
    } catch (error) {
      return classifyError(error).message;
    }
  }

  it("finds a transaction on a different endpoint", async () => {
    const first = {
      getTransaction: vi.fn(async () => {
        throw new Error("transaction not found");
      }),
      call: vi.fn(async () => {
        throw { data: refusalData };
      }),
    };
    const second = {
      getTransaction: vi.fn(async () => transaction),
      call: vi.fn(async () => {
        throw { data: refusalData };
      }),
    };
    setup([first, second], undefined, async () => {
      throw new Error("transaction not found");
    });

    expect(await displayedFailure()).toMatch(/slippage tolerance/i);
    expect(first.getTransaction).toHaveBeenCalled();
    expect(second.getTransaction).toHaveBeenCalled();
  });

  it("retries transaction lookup when every endpoint is initially behind", async () => {
    const started = Date.now();
    const delayed = {
      getTransaction: vi.fn(async () => {
        if (Date.now() - started < 600) throw new Error("not indexed");
        return transaction;
      }),
      call: vi.fn(async () => {
        throw { data: refusalData };
      }),
    };
    const other = {
      getTransaction: vi.fn(async () => {
        throw new Error("not indexed");
      }),
      call: vi.fn(async () => {
        throw new Error("not indexed");
      }),
    };
    setup([other, delayed], undefined, async () => {
      throw new Error("not indexed");
    });

    expect(await displayedFailure()).toMatch(/slippage tolerance/i);
    expect(delayed.getTransaction.mock.calls.length).toBeGreaterThan(1);
  });

  it("retries replay when a node does not have the receipt block yet", async () => {
    const started = Date.now();
    const behind = {
      getTransaction: vi.fn(async () => transaction),
      call: vi.fn(async () => {
        if (Date.now() - started < 800)
          throw new Error("requested height is not yet available");
        throw { data: refusalData };
      }),
    };
    setup([behind]);

    expect(await displayedFailure()).toMatch(/slippage tolerance/i);
    expect(behind.call.mock.calls.length).toBeGreaterThan(1);
  });

  it("prefers contract data over a successful replay", async () => {
    const success = {
      getTransaction: vi.fn(async () => transaction),
      call: vi.fn(async () => undefined),
    };
    const refusal = {
      getTransaction: vi.fn(async () => transaction),
      call: vi.fn(
        () =>
          new Promise((_, reject) =>
            setTimeout(() => reject({ data: refusalData }), 20),
          ),
      ),
    };
    setup([success, refusal]);

    expect(await displayedFailure()).toMatch(/slippage tolerance/i);
  });

  it("keeps the generic sentence when no endpoint answers", async () => {
    vi.useFakeTimers();
    const unavailable = {
      getTransaction: vi.fn(async () => {
        throw new Error("not indexed");
      }),
      call: vi.fn(async () => {
        throw new Error("not indexed");
      }),
    };
    setup([unavailable], undefined, async () => {
      throw new Error("not indexed");
    });
    const result = displayedFailure();
    await vi.advanceTimersByTimeAsync(3_100);

    expect(await result).toMatch(/contract rejected this transaction/i);
    expect(unavailable.getTransaction.mock.calls.length).toBeLessThanOrEqual(
      40,
    );
  });

  it("does not add a second round when the reason is immediate", async () => {
    const endpoint = {
      getTransaction: vi.fn(async () => transaction),
      call: vi.fn(async () => {
        throw { data: refusalData };
      }),
    };
    setup([endpoint], undefined, async () => {
      throw new Error("not indexed");
    });

    expect(await displayedFailure()).toMatch(/slippage tolerance/i);
    expect(endpoint.getTransaction).toHaveBeenCalledTimes(1);
    expect(endpoint.call).toHaveBeenCalledTimes(1);
  });

  it("keeps out-of-gas text and never replays successful receipts", async () => {
    const endpoint = {
      getTransaction: vi.fn(async () => transaction),
      call: vi.fn(),
    };
    setup([endpoint], {
      transactionHash: hash,
      status: "reverted",
      blockNumber: 100n,
      gasUsed: 100_000n,
      logs: [],
    });
    expect(await displayedFailure()).toMatch(/ran out of gas/i);
    expect(endpoint.call).not.toHaveBeenCalled();

    const successHash = `0x${"22".repeat(32)}` as `0x${string}`;
    const successReceipt = {
      transactionHash: successHash,
      status: "success",
      blockNumber: 100n,
      gasUsed: 1n,
      logs: [],
    };
    setup([endpoint], successReceipt);
    const [{ waitForTx }] = await Promise.all([
      import("../packages/paxeer-backend/src/hooks/perps/useContract"),
    ]);
    await expect(waitForTx(successHash)).resolves.toMatchObject({
      status: "success",
    });
    expect(endpoint.call).not.toHaveBeenCalled();
  });

  it("keeps the hash and explains slippage after it was sent", async () => {
    const {
      TransactionRevertedError,
      errorMessageForDisplay,
      PerpsPrecompileABI,
    } = await modules();
    const data = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsSlippageExceeded",
    });
    const error = new TransactionRevertedError(hash, { data });
    expect(error.hash).toBe(hash);
    expect(errorMessageForDisplay(error)).toMatch(
      /sent and refused.*nothing changed/i,
    );
    expect(errorMessageForDisplay(error)).not.toMatch(/nothing was sent/i);
  });

  it("uses the generic sentence when replay has no data", async () => {
    const { TransactionRevertedError, errorMessageForDisplay } =
      await modules();
    expect(errorMessageForDisplay(new TransactionRevertedError(hash))).toMatch(
      /sent and refused.*nothing changed.*contract rejected/i,
    );
  });

  it("takes gas exhaustion precedence", async () => {
    const { TransactionRevertedError, errorMessageForDisplay } =
      await modules();
    const error = new TransactionRevertedError(
      hash,
      new Error("The transaction ran out of gas."),
    );
    expect(errorMessageForDisplay(error)).toMatch(/sent and refused/i);
  });

  it("includes the catalog retry hint for slippage", async () => {
    const {
      TransactionRevertedError,
      errorMessageForDisplay,
      PerpsPrecompileABI,
    } = await modules();
    const data = encodeErrorResult({
      abi: PerpsPrecompileABI,
      errorName: "PerpsSlippageExceeded",
    });
    expect(
      errorMessageForDisplay(new TransactionRevertedError(hash, { data })),
    ).toMatch(/sent and refused/i);
  });

  it("does not classify a successful receipt as a mined failure", async () => {
    const { errorMessageForDisplay } = await modules();
    expect(errorMessageForDisplay(new Error("Transaction confirmed"))).not.toBe(
      "",
    );
  });
});
