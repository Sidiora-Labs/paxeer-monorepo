import {
  isAddress,
  stringify,
  TimeoutError,
  type Account,
  type Address,
  type Hash,
  type WalletClient,
} from "viem";
import {
  isHeightUnavailableError,
  PAXEER_SUBMISSION_RPC_TIMEOUT_MS,
} from "../../core/rpc";
import { contractAction } from "../../region";
import {
  getPublicClient,
  getWalletClient,
  getSubmissionClient,
  getEndpointClients,
  getPreflightEndpointClients,
} from "@paxeer-network/paxeer-backend/core/viem/clients";
import { paxeerChain } from "@paxeer-network/paxeer-backend/core/chain";
import { createLogger } from "@paxeer-network/paxeer-backend/core/log/logger";
import { gasWithMargin } from "@paxeer-network/paxeer-backend/core/network/gas";
import {
  SubmissionPreflightError,
  markNotSent,
  networkTookNothing,
  walletSpendRefusal,
  WalletSendTimeoutError,
  isSubmissionTransportError,
} from "@paxeer-network/paxeer-backend/core/errors/submission";

const log = createLogger("perps:contract");

function hasCauseOf<T extends Error>(
  raw: unknown,
  Type: new (...args: any[]) => T,
) {
  let current: unknown = raw;
  for (let depth = 0; depth < 12 && current; depth++) {
    if (
      current instanceof Type ||
      (current instanceof Error && current.name === Type.name)
    )
      return true;
    if (typeof current !== "object") return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function readContract(params: {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  account?: Address;
}) {
  const client = getPublicClient();
  return client.readContract(params as any);
}

/** Read an action's state at a block all healthy endpoints can serve. */
export async function actionReadContract(params: {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  account?: Address;
}) {
  const deadline = Date.now() + PREFLIGHT_ACTION_BUDGET_MS;
  const observedRecently =
    highestObservedAt !== 0 && Date.now() - highestObservedAt <= 60_000;
  let initialError: unknown;
  let initialTimedOut = false;
  let initialRead:
    | Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>
    | undefined;
  if (!observedRecently) {
    initialRead = Promise.resolve()
      .then(() => readContract(params))
      .then(
        (value) => ({ ok: true as const, value }),
        (error) => ({ ok: false as const, error }),
      );
    let initialTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ timedOut: true }>((resolve) => {
      initialTimer = setTimeout(
        () => resolve({ timedOut: true }),
        Math.max(
          1,
          Math.min(PREFLIGHT_INITIAL_READ_TIMEOUT_MS, deadline - Date.now()),
        ),
      );
    });
    const first = await Promise.race([initialRead, timeout]);
    if (initialTimer) clearTimeout(initialTimer);
    if ("timedOut" in first) {
      initialTimedOut = true;
      initialError = Object.assign(new Error("Action read timed out"), {
        name: "TimeoutError",
      });
    } else if (first.ok) {
      return first.value;
    } else {
      initialError = first.error;
      if (!isActionReadFallbackError(first.error)) throw first.error;
    }
  }

  const clients = getPreflightEndpointClients().slice(0, 5);
  let blockNumber = await newestPreflightBlock(clients);
  if (blockNumber === undefined && Date.now() < deadline)
    blockNumber = await newestPreflightBlock(clients);
  if (blockNumber === undefined && initialTimedOut && initialRead) {
    let lateTimer: ReturnType<typeof setTimeout> | undefined;
    const lateTimeout = new Promise<{ timedOut: true }>((resolve) => {
      lateTimer = setTimeout(
        () => resolve({ timedOut: true }),
        Math.max(1, deadline - Date.now()),
      );
    });
    const lateInitial = await Promise.race([initialRead, lateTimeout]);
    if (lateTimer) clearTimeout(lateTimer);
    if (!("timedOut" in lateInitial) && lateInitial.ok)
      return lateInitial.value;
    if (!("timedOut" in lateInitial) && !lateInitial.ok)
      initialError = lateInitial.error;
  }
  if (blockNumber === undefined)
    throw new SubmissionPreflightError(
      "simulation",
      initialError ??
        new Error("No RPC endpoint supplied a current block for action read"),
    );

  const attempts = clients.map((client) =>
    createActionReadAttempt(client, params, blockNumber, deadline),
  );
  const pending = new Set(attempts.map((_, index) => index));
  if (initialTimedOut && initialRead) pending.add(attempts.length);
  let lastError: unknown = initialError;
  try {
    while (pending.size > 0 && Date.now() < deadline) {
      const remaining = Math.max(1, deadline - Date.now());
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const settled = await Promise.race([
          ...[...pending].map((index) => {
            const promise =
              index === attempts.length
                ? initialRead!
                : attempts[index].promise.then(
                    (value) => ({ ok: true as const, value }),
                    (error) => ({ ok: false as const, error }),
                  );
            return promise.then((outcome) => ({ index, ...outcome }));
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new SubmissionPreflightError(
                    "simulation",
                    new Error("Action read deadline exceeded"),
                  ),
                ),
              remaining,
            );
          }),
        ]);
        pending.delete(settled.index);
        if (settled.ok) return settled.value;
        if (settled.index === attempts.length) {
          lastError = settled.error;
          continue;
        }
        if (hasRevertData(settled.error)) throw settled.error;
        lastError = settled.error;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw new SubmissionPreflightError(
      "simulation",
      lastError ??
        new Error("No RPC endpoint supplied the requested action-read height"),
    );
  } finally {
    for (const attempt of attempts) attempt.cancel();
  }
}

// The chain enforces a minimum gas price of 10 wei. The RPC's fee
// suggestions (base fee ~0 on this chain) can come back below that,
// and a wallet that trusts them signs a tx the chain never includes.
// Clamp both EIP-1559 fee fields to the floor before sending.
const MIN_FEE_PER_GAS_WEI = 10n;
const PREFLIGHT_HEAD_TIMEOUT_MS = 700;
const PREFLIGHT_HEAD_BUDGET_MS = 3_000;
const PREFLIGHT_ACTION_BUDGET_MS = 10_000;
const PREFLIGHT_INITIAL_READ_TIMEOUT_MS = 3_000;
const PREFLIGHT_DUPLICATE_DELAY_MS = 2_500;
const PREFLIGHT_TRANSPORT_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000] as const;
const PREFLIGHT_RECHECK_REQUEST_TIMEOUT_MS = 8_000;
const PREFLIGHT_RECHECK_PAUSE_MS = 250;
const PREFLIGHT_HEIGHT_RETRIES = 8;

let highestObservedBlock = 0n;
let highestObservedAt = 0;

/** Record a block already observed by this page, such as a transaction receipt. */
export function recordObservedBlock(blockNumber: bigint | number) {
  const block = BigInt(blockNumber);
  if (block > highestObservedBlock) {
    highestObservedBlock = block;
    highestObservedAt = Date.now();
  }
}

export function resetObservedBlock() {
  highestObservedBlock = 0n;
  highestObservedAt = 0;
}

function isPreflightTransportError(raw: unknown): boolean {
  if (isSubmissionTransportError(raw) || isHeightUnavailableError(raw))
    return true;
  const message = raw instanceof Error ? raw.message : String(raw);
  return /preflight (?:head|transport) timeout/i.test(message);
}

function isActionReadFallbackError(raw: unknown): boolean {
  if (isHeightUnavailableError(raw) || hasRevertData(raw)) return true;
  let current: unknown = raw;
  for (let depth = 0; depth < 12 && current; depth++) {
    if (current instanceof Error) {
      if (
        current.name === "TimeoutError" ||
        current.name === "HttpRequestError" ||
        current.name === "RpcRequestError"
      )
        return true;
    }
    if (typeof current !== "object") return false;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function hasRevertData(raw: unknown): boolean {
  let current: unknown = raw;
  for (let depth = 0; depth < 12 && current; depth++) {
    if (typeof current !== "object") return false;
    const value = current as {
      data?: unknown;
      error?: unknown;
      cause?: unknown;
    };
    if (
      typeof value.data === "string" &&
      value.data !== "0x" &&
      /^0x[0-9a-f]+$/i.test(value.data)
    )
      return true;
    current = value.cause ?? value.error;
  }
  return false;
}

function isConclusivePreflightRefusal(raw: unknown): boolean {
  if (hasRevertData(raw)) return true;
  const message = raw instanceof Error ? raw.message : String(raw);
  return /insufficient funds for gas/i.test(message);
}

function isUndecodedExecutionRevert(raw: unknown): boolean {
  if (hasRevertData(raw)) return false;
  let current: unknown = raw;
  for (let depth = 0; depth < 12 && current; depth++) {
    if (
      current instanceof Error ||
      (typeof current === "object" && current !== null)
    ) {
      const name = (current as { name?: unknown }).name;
      if (name === "ExecutionRevertedError") return true;
    }
    if (typeof current === "object") {
      const value = current as { details?: unknown; cause?: unknown };
      if (
        typeof value.details === "string" &&
        /execution reverted|vm exception/i.test(value.details)
      )
        return true;
      current = value.cause;
      continue;
    }
    break;
  }
  return false;
}

// HTTP 400 from an application RPC is already a meaningful refusal when it has no revert payload.
function isApplicationHttpError(raw: unknown): boolean {
  return (
    raw instanceof Error &&
    raw.name === "HttpRequestError" &&
    (raw as { status?: unknown }).status === 400
  );
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("preflight head timeout")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function newestPreflightBlock(
  clients: readonly ReturnType<typeof getEndpointClients>[number][],
): Promise<bigint | undefined> {
  if (clients.length === 0)
    return highestObservedBlock > 0n ? highestObservedBlock : undefined;

  return new Promise<bigint | undefined>((resolve) => {
    const startedAt = Date.now();
    let settled = 0;
    let finished = false;
    let highest = highestObservedBlock;
    let successfulHeads = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const clearTimers = () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
    const finish = (value: bigint | undefined) => {
      if (finished) return;
      finished = true;
      clearTimers();
      resolve(value);
    };
    const currentHighest = () =>
      successfulHeads > 0 || highestObservedBlock > 0n ? highest : undefined;
    const onHead = (head: bigint | undefined) => {
      if (finished) return;
      settled++;
      if (head !== undefined) {
        successfulHeads++;
        if (head > highest) highest = head;
      }
      const elapsed = Date.now() - startedAt;
      if (settled === clients.length || elapsed >= PREFLIGHT_HEAD_TIMEOUT_MS) {
        if (successfulHeads > 0 || highestObservedBlock > 0n)
          finish(currentHighest());
        else if (settled === clients.length) finish(undefined);
      }
    };

    const headTimeout = setTimeout(() => {
      timers.delete(headTimeout);
      if (finished) return;
      if (successfulHeads > 0 || highestObservedBlock > 0n)
        finish(currentHighest());
    }, PREFLIGHT_HEAD_TIMEOUT_MS);
    timers.add(headTimeout);
    const budgetTimeout = setTimeout(() => {
      timers.delete(budgetTimeout);
      finish(currentHighest());
    }, PREFLIGHT_HEAD_BUDGET_MS);
    timers.add(budgetTimeout);

    for (const client of clients) {
      let requestTimer: ReturnType<typeof setTimeout> | undefined;
      let requestSettled = false;
      const request = Promise.resolve().then(() =>
        client.getBlockNumber({ cacheTime: 0 }),
      );
      const onSettled = (head: bigint | undefined) => {
        if (requestSettled) return;
        requestSettled = true;
        if (requestTimer !== undefined) {
          clearTimeout(requestTimer);
          timers.delete(requestTimer);
        }
        onHead(head);
      };
      request.then(
        (head) => onSettled(head),
        () => onSettled(undefined),
      );
      requestTimer = setTimeout(
        () => onSettled(undefined),
        PREFLIGHT_HEAD_BUDGET_MS,
      );
      timers.add(requestTimer);
    }
  });
}

type ActionReadAttempt = {
  promise: Promise<unknown>;
  cancel: () => void;
};

function createActionReadAttempt(
  client: ReturnType<typeof getPreflightEndpointClients>[number],
  params: Parameters<typeof readContract>[0],
  blockNumber: bigint,
  deadline: number,
): ActionReadAttempt {
  let resolvePromise!: (value: unknown) => void;
  let rejectPromise!: (error: unknown) => void;
  const promise = new Promise<unknown>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let finished = false;
  let active = 0;
  let firstPending = true;
  let unavailableAttempts = 0;
  let requestAttempts = 0;
  const controllers = new Set<AbortController>();

  const clearTimers = () => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  };
  const finish = (value: unknown, error = false) => {
    if (finished) return;
    finished = true;
    clearTimers();
    for (const controller of controllers) controller.abort();
    controllers.clear();
    if (error) rejectPromise(value);
    else resolvePromise(value);
  };
  const schedule = (callback: () => void, delay: number) => {
    if (finished || Date.now() >= deadline) return;
    const timer = setTimeout(
      () => {
        timers.delete(timer);
        callback();
      },
      Math.max(1, Math.min(delay, deadline - Date.now())),
    );
    timers.add(timer);
  };
  const launch = () => {
    if (finished || Date.now() >= deadline || active >= 2) return;
    requestAttempts++;
    active++;
    const controller = new AbortController();
    controllers.add(controller);
    Promise.resolve()
      .then(() =>
        client.readContract({
          ...params,
          blockNumber,
          signal: controller.signal,
        } as any),
      )
      .then(
        (value) => {
          active--;
          controllers.delete(controller);
          finish(value);
        },
        (error) => {
          active--;
          controllers.delete(controller);
          if (finished) return;
          if (firstPending) firstPending = false;
          if (hasRevertData(error)) {
            finish(error, true);
            return;
          }
          if (isHeightUnavailableError(error)) {
            unavailableAttempts++;
            if (unavailableAttempts >= PREFLIGHT_HEIGHT_RETRIES) {
              finish(error, true);
              return;
            }
            schedule(launch, PREFLIGHT_RECHECK_PAUSE_MS);
            return;
          }
          if (!isActionReadFallbackError(error)) {
            finish(error, true);
            return;
          }
          if (requestAttempts >= 5) {
            finish(error, true);
            return;
          }
          schedule(
            launch,
            PREFLIGHT_TRANSPORT_RETRY_DELAYS_MS[requestAttempts - 1] ?? 2_000,
          );
        },
      );
  };

  launch();
  schedule(() => {
    if (firstPending) launch();
  }, PREFLIGHT_DUPLICATE_DELAY_MS);
  schedule(
    () =>
      finish(
        Object.assign(new Error("Action read deadline exceeded"), {
          name: "TimeoutError",
        }),
        true,
      ),
    Math.max(1, deadline - Date.now()),
  );
  return {
    promise,
    cancel: () => {
      if (finished) return;
      finished = true;
      clearTimers();
      for (const controller of controllers) controller.abort();
      controllers.clear();
      resolvePromise(undefined);
    },
  };
}

async function recheckPreflight(
  call: Record<string, unknown>,
  initialError: unknown,
  options: {
    failed: "simulation" | "gas" | "both";
    initialGas?: bigint;
  },
): Promise<bigint> {
  const clients = getPreflightEndpointClients().slice(0, 6);
  const deadline = Date.now() + PAXEER_SUBMISSION_RPC_TIMEOUT_MS;
  let lastTransportError: unknown = initialError;
  const blockNumber = await newestPreflightBlock(clients);
  if (blockNumber === undefined) {
    if (
      initialError instanceof Error &&
      initialError.name === "HttpRequestError"
    )
      throw initialError;
    throw new SubmissionPreflightError(
      "simulation",
      new Error("No RPC endpoint supplied a current block"),
    );
  }

  type Outcome =
    | { kind: "success"; gas?: bigint }
    | { kind: "refusal"; error: unknown }
    | { kind: "undecoded-refusal"; error: unknown }
    | { kind: "transport"; error: unknown };
  const outcomes: Promise<Outcome & { method: "simulate" | "estimate" }>[] = [];
  const run = async (
    client: (typeof clients)[number],
    method: "simulate" | "estimate",
  ): Promise<Outcome> => {
    let lastError: unknown = initialError;
    let unavailableAttempts = 0;
    while (Date.now() < deadline) {
      try {
        const timeout = Math.min(
          method === "estimate"
            ? PAXEER_SUBMISSION_RPC_TIMEOUT_MS
            : PREFLIGHT_RECHECK_REQUEST_TIMEOUT_MS,
          Math.max(1, deadline - Date.now()),
        );
        if (method === "simulate") {
          await withTimeout(
            client.simulateContract({
              ...call,
              blockNumber,
            } as any),
            timeout,
          );
          return { kind: "success" };
        }
        const gas = await withTimeout<bigint>(
          client.estimateContractGas({
            ...call,
            blockNumber,
          } as any) as Promise<bigint>,
          timeout,
        );
        return { kind: "success", gas };
      } catch (error) {
        lastError = error;
        if (isHeightUnavailableError(error)) {
          unavailableAttempts++;
          if (unavailableAttempts >= PREFLIGHT_HEIGHT_RETRIES)
            return { kind: "transport", error };
          if (Date.now() + PREFLIGHT_RECHECK_PAUSE_MS >= deadline) break;
          await new Promise((resolve) =>
            setTimeout(resolve, PREFLIGHT_RECHECK_PAUSE_MS),
          );
          continue;
        }
        if (isConclusivePreflightRefusal(error))
          return { kind: "refusal", error };
        if (isUndecodedExecutionRevert(error))
          return { kind: "undecoded-refusal", error };
        return { kind: "transport", error };
      }
    }
    return { kind: "transport", error: lastError };
  };

  const methods: ("simulate" | "estimate")[] =
    options.failed === "simulation" && options.initialGas !== undefined
      ? ["simulate"]
      : ["simulate", "estimate"];
  for (const method of methods)
    for (const client of clients)
      outcomes.push(
        run(client, method).then((value) => ({ ...value, method })),
      );

  let transportCount = 0;
  // A fast estimate is not evidence that eth_call passed at the pinned head.
  let simulated = false;
  let simulationsLeft = clients.length;
  let gas = options.initialGas;
  let undecodedRefusal: unknown;
  while (outcomes.length > 0 && Date.now() < deadline) {
    const settled = await Promise.race(
      outcomes.map((promise, index) =>
        promise.then((value) => ({ index, value })),
      ),
    );
    outcomes.splice(settled.index, 1);
    if (settled.value.method === "simulate") simulationsLeft--;
    if (settled.value.kind === "refusal") {
      throw markNotSent(settled.value.error);
    }
    if (settled.value.kind === "undecoded-refusal") {
      undecodedRefusal ??= settled.value.error;
    } else if (settled.value.kind === "success") {
      if (settled.value.method === "simulate") simulated = true;
      else gas ??= settled.value.gas;
      if (simulated && gas !== undefined) return gas;
    } else {
      transportCount++;
      lastTransportError = settled.value.error;
    }
    if (!simulated && !simulationsLeft) break;
  }
  if (undecodedRefusal !== undefined) throw markNotSent(undecodedRefusal);
  throw new SubmissionPreflightError(
    options.failed === "gas" ? "gas" : "simulation",
    transportCount > 0 ? lastTransportError : initialError,
  );
}

async function estimateClampedFees(client = getSubmissionClient()): Promise<{
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}> {
  let maxFeePerGas = MIN_FEE_PER_GAS_WEI;
  let maxPriorityFeePerGas = MIN_FEE_PER_GAS_WEI;
  let est: {
    maxFeePerGas?: bigint;
    maxPriorityFeePerGas?: bigint;
  };
  try {
    est = await client.estimateFeesPerGas();
  } catch (error) {
    log.warn("Fee estimation failed; using chain minimum", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { maxFeePerGas, maxPriorityFeePerGas };
  }
  if (est.maxFeePerGas && est.maxFeePerGas > maxFeePerGas) {
    maxFeePerGas = est.maxFeePerGas;
  }
  if (
    est.maxPriorityFeePerGas &&
    est.maxPriorityFeePerGas > maxPriorityFeePerGas
  ) {
    maxPriorityFeePerGas = est.maxPriorityFeePerGas;
  }
  // maxFee must always cover the priority tip.
  if (maxPriorityFeePerGas > maxFeePerGas) maxFeePerGas = maxPriorityFeePerGas;
  return { maxFeePerGas, maxPriorityFeePerGas };
}

type WriteParams = {
  opening?: import("../../nativeOpening").OpeningTracker;
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
};

const pendingWrites = new Map<string, Promise<Hash>>();

export async function writeContract(params: WriteParams): Promise<Hash> {
  const walletClient = await getWalletClient();
  if (!walletClient) {
    log.error("No wallet client; wallet probably disconnected");
    throw markNotSent(
      new Error("Wallet not connected — please connect your wallet"),
    );
  }

  const account = walletClient.account;
  if (!account) {
    log.error("Wallet client has no account");
    throw markNotSent(new Error("No active account"));
  }

  // Equal orders can be intentional, even with no client ID. The contract
  // action distinguishes an explicit reduce-only placeOrder from an open.
  if (["open", "sell", "swap"].includes(contractAction(params)))
    return sendContract(params, walletClient, account);

  // Share only an identical pending call. A later deliberate retry gets a
  // fresh simulation, even when the first wallet request was rejected.
  const key = stringify([
    account.address,
    params.address,
    params.functionName,
    params.args ?? [],
    params.value ?? 0n,
  ]);
  const pending = pendingWrites.get(key);
  if (pending) return pending;
  const result = sendContract(params, walletClient, account).finally(() =>
    pendingWrites.delete(key),
  );
  pendingWrites.set(key, result);
  return result;
}

async function sendContract(
  params: WriteParams,
  walletClient: WalletClient,
  account: Account,
): Promise<Hash> {
  // Preflight: simulate the call against the public RPC so a genuine
  // revert surfaces its decoded reason HERE. Without this, the embedded
  // wallet backend simulates server-side and a revert comes back as an
  // opaque `request failed: 500` that the UI mislabels; injected
  // wallets would burn gas on a doomed tx instead.
  const call = {
    account: account.address,
    address: params.address,
    abi: params.abi,
    functionName: params.functionName,
    args: params.args ?? [],
    ...(params.value ? { value: params.value } : {}),
  } as any;
  const publicClient = getSubmissionClient();
  // These are independent preflight reads. Run them together, while giving a
  // decoded simulation revert priority over a generic estimate failure.
  const [simulation, gasEstimate, fees] = await Promise.allSettled([
    publicClient.simulateContract(call),
    publicClient.estimateContractGas(call),
    estimateClampedFees(publicClient),
  ]);
  if (fees.status === "rejected") throw markNotSent(fees.reason);

  if (
    simulation.status === "rejected" &&
    isApplicationHttpError(simulation.reason) &&
    !hasRevertData(simulation.reason)
  )
    throw markNotSent(simulation.reason);
  if (
    gasEstimate.status === "rejected" &&
    isApplicationHttpError(gasEstimate.reason) &&
    !hasRevertData(gasEstimate.reason)
  )
    throw markNotSent(gasEstimate.reason);

  const simulationTransportFailure =
    simulation.status === "rejected" &&
    isPreflightTransportError(simulation.reason);
  const gasTransportFailure =
    gasEstimate.status === "rejected" &&
    isPreflightTransportError(gasEstimate.reason);
  const simulationNeedsRecheck =
    simulation.status === "rejected" &&
    (!simulationTransportFailure ||
      isHeightUnavailableError(simulation.reason));
  const gasNeedsRecheck =
    gasEstimate.status === "rejected" &&
    (!gasTransportFailure || isHeightUnavailableError(gasEstimate.reason));
  const needsRecheck = simulationNeedsRecheck || gasNeedsRecheck;
  if (!needsRecheck) {
    if (simulationTransportFailure)
      throw new SubmissionPreflightError("simulation", simulation.reason);
    if (gasTransportFailure)
      throw new SubmissionPreflightError("gas", gasEstimate.reason);
  }

  // Gas limit: eth_estimateGas on the public client plus a 20% margin,
  // which covers log gas of a fill the simulation did not see. Fees are
  // estimated here and clamped to the chain's 10 wei minimum gas price —
  // wallet-side estimation was producing sub-floor fees the chain
  // silently never included.
  const preflightGas = needsRecheck
    ? await recheckPreflight(
        call,
        simulation.status === "rejected"
          ? simulation.reason
          : gasEstimate.status === "rejected"
            ? gasEstimate.reason
            : new Error("preflight recheck requested"),
        {
          failed:
            simulationNeedsRecheck && gasNeedsRecheck
              ? "both"
              : simulationNeedsRecheck
                ? "simulation"
                : "gas",
          initialGas:
            gasEstimate.status === "fulfilled" ? gasEstimate.value : undefined,
        },
      )
    : gasEstimate.status === "fulfilled"
      ? gasEstimate.value
      : undefined;
  if (preflightGas === undefined)
    throw new SubmissionPreflightError(
      "gas",
      new Error("Gas estimation did not return a value"),
    );
  const gas = gasWithMargin(preflightGas);
  const { maxFeePerGas, maxPriorityFeePerGas } = fees.value;

  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("paxeer-network:wallet-requested"));
  let hash: `0x${string}`;
  try {
    await params.opening?.before(account.address, params.functionName);
    hash = await walletClient.writeContract({
      chain: paxeerChain,
      account,
      address: params.address,
      abi: params.abi,
      functionName: params.functionName,
      args: params.args ?? [],
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
      ...(params.value ? { value: params.value } : {}),
    } as any);
  } catch (error) {
    const refusal = walletSpendRefusal(error);
    if (refusal) throw refusal;
    if (hasCauseOf(error, TimeoutError))
      throw new WalletSendTimeoutError(error);
    if (networkTookNothing(error)) throw markNotSent(error);
    throw error;
  }
  params.opening?.broadcast(hash);
  recordTransactionBroadcast(hash);
  return hash;
}

// Transaction confirmation.
//
// The chain is a Sei-EVM fork with instant CometBFT finality (no
// reorgs), so confirmation only needs ONE RPC method:
// `eth_getTransactionReceipt`, polled until the receipt lands.
//
// We deliberately do NOT use viem's `waitForTransactionReceipt`. Its
// replacement-detection path gates every receipt fetch behind
// `eth_getTransactionByHash` inside a 6-attempt exponential retry
// ladder (~12.6 s per cycle). Sei-lineage RPCs only surface txs by
// hash once the async EVM indexer flushes them, and report not-found
// as a JSON-RPC *error* rather than geth's `null` — so viem either
// burns the whole timeout without ever asking for the receipt, or
// rejects with an unrecognized error after ~13 s of retries. Both
// showed up as "tx failed" toasts for transactions that confirmed
// on-chain in under a second. Replacement detection buys nothing on
// an instant-finality chain with no fee-bump UX, so we drop it.
//
// A reverted receipt throws; a missing receipt past the deadline
// throws a timeout the error classifier maps to `RPC_TX_TIMEOUT`.
// We never synthesize success.

const RECEIPT_TIMEOUT_MS = 30_000;
const RECEIPT_POLL_INTERVAL_MS = 400;

export interface WaitForTxResult {
  status: "success";
  transactionHash: `0x${string}`;
  blockNumber: bigint;
  /** Raw receipt logs are retained for truthful post-submit fill notices. */
  logs: readonly unknown[];
}

/**
 * True when an error means "receipt not indexed yet — keep polling".
 * Covers viem's TransactionReceiptNotFoundError (RPC returned null)
 * and Sei-style error-shaped not-found responses.
 */
function isReceiptPendingError(err: unknown): boolean {
  const name = err instanceof Error ? err.name : "";
  if (name === "TransactionReceiptNotFoundError") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /not\s*(be\s*)?found|does not exist|indexing|not indexed/i.test(msg);
}

export interface PendingTransaction {
  readonly chainId: number;
  /** Null until the node indexes the broadcast's sender; it blocks every account meanwhile. */
  readonly account: Address | null;
  readonly hash: Hash;
}

export const PENDING_TRANSACTIONS_KEY = "paxeer:pending-transactions:v1";
let pendingTransactions: readonly PendingTransaction[] = [];
const transactionListeners = new Set<() => void>();
const receiptWaits = new Map<Hash, Promise<WaitForTxResult>>();

export function subscribePendingTransactions(listener: () => void) {
  transactionListeners.add(listener);
  return () => {
    transactionListeners.delete(listener);
  };
}

export function getPendingTransactions(): readonly PendingTransaction[] {
  return pendingTransactions;
}

function decodePendingTransactions(raw: string | null): PendingTransaction[] {
  if (raw === null) return [];
  const records: unknown = JSON.parse(raw);
  if (!Array.isArray(records))
    throw new Error("Invalid pending transaction journal");
  return records.map((record: unknown) => {
    if (
      typeof record !== "object" ||
      record === null ||
      !("chainId" in record) ||
      record.chainId !== paxeerChain.id ||
      !("account" in record) ||
      !(
        record.account === null ||
        (typeof record.account === "string" && isAddress(record.account))
      ) ||
      !("hash" in record) ||
      typeof record.hash !== "string" ||
      !/^0x[0-9a-fA-F]{64}$/.test(record.hash)
    ) {
      throw new Error("Invalid pending transaction journal entry");
    }
    return {
      chainId: record.chainId,
      account: record.account,
      hash: record.hash as Hash,
    };
  });
}

function notifyTransactions() {
  for (const listener of transactionListeners) listener();
}

/** Called before allowing a financial operation. Storage errors must remain visible. */
export function hydratePendingTransactions() {
  if (typeof window === "undefined")
    throw new Error("Transaction recovery requires browser storage");
  const stored = decodePendingTransactions(
    window.localStorage.getItem(PENDING_TRANSACTIONS_KEY),
  );
  const merged = new Map(stored.map((record) => [record.hash, record]));
  for (const record of pendingTransactions) merged.set(record.hash, record);
  pendingTransactions = [...merged.values()];
  window.localStorage.setItem(
    PENDING_TRANSACTIONS_KEY,
    JSON.stringify(pendingTransactions),
  );
  notifyTransactions();
}

function persistTransactions() {
  // Keep the in-memory hash even if durable storage fails after a broadcast.
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        PENDING_TRANSACTIONS_KEY,
        JSON.stringify(pendingTransactions),
      );
    }
  } finally {
    notifyTransactions();
  }
}

/** Exposes the hash synchronously, before any receipt RPC or transaction lookup. */
export function recordTransactionBroadcast(hash: Hash) {
  if (pendingTransactions.some((record) => record.hash === hash)) return;
  pendingTransactions = [
    ...pendingTransactions,
    { chainId: paxeerChain.id, account: null, hash },
  ];
  if (typeof window !== "undefined") {
    try {
      hydratePendingTransactions();
    } finally {
      notifyTransactions();
    }
  } else {
    notifyTransactions();
  }
}

function forgetTransaction(hash: Hash) {
  pendingTransactions = pendingTransactions.filter(
    (record) => record.hash !== hash,
  );
  persistTransactions();
}

export class TransactionRevertedError extends Error {
  constructor(
    readonly hash: Hash,
    cause?: unknown,
  ) {
    super(`Transaction reverted (hash: ${hash})`);
    this.name = "TransactionRevertedError";
    if (cause !== undefined)
      Object.defineProperty(this, "cause", { value: cause, enumerable: true });
  }
}

const MINED_FAILURE_TOTAL_BUDGET_MS = 3_000;
const MINED_FAILURE_RETRY_PAUSE_MS = 200;
const MINED_FAILURE_MAX_ROUNDS = 6;
const MINED_FAILURE_REQUEST_TIMEOUT_MS = 700;

function replayHasContractData(raw: unknown): boolean {
  return hasRevertData(raw);
}

const REPLAY_SUCCESS = Symbol("replay-success");

type MinedTransaction = Awaited<
  ReturnType<ReturnType<typeof getPublicClient>["getTransaction"]>
>;

async function findMinedTransaction(
  hash: Hash,
  deadline: number,
): Promise<MinedTransaction | undefined> {
  const clients = getPreflightEndpointClients();
  for (let round = 0; round < MINED_FAILURE_MAX_ROUNDS; round++) {
    if (Date.now() >= deadline) break;
    const attempts = clients.map((client) =>
      withTimeout(
        client.getTransaction({ hash }),
        Math.min(
          MINED_FAILURE_REQUEST_TIMEOUT_MS,
          Math.max(1, deadline - Date.now()),
        ),
      )
        .then((transaction) => ({ transaction }))
        .catch(() => ({ transaction: undefined })),
    );
    const pending = new Set(attempts);
    while (pending.size > 0) {
      const result = await Promise.race(
        [...pending].map((attempt) =>
          attempt.then((value) => ({ attempt, value })),
        ),
      );
      pending.delete(result.attempt);
      if (result.value.transaction) return result.value.transaction;
    }
    if (round + 1 >= MINED_FAILURE_MAX_ROUNDS || Date.now() >= deadline) break;
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.min(MINED_FAILURE_RETRY_PAUSE_MS, deadline - Date.now()),
      ),
    );
  }
  return undefined;
}

async function replayMinedFailure(
  transaction: MinedTransaction,
  blockNumber: bigint,
  deadline: number,
): Promise<unknown | typeof REPLAY_SUCCESS | undefined> {
  const clients = getPreflightEndpointClients();
  const data = transaction.input;
  const call = {
    account: transaction.from,
    to: transaction.to,
    data,
    value: transaction.value,
    gas: transaction.gas,
  } as const;
  const replayFromEndpoint = async (client: (typeof clients)[number]) => {
    for (let round = 0; round < MINED_FAILURE_MAX_ROUNDS; round++) {
      if (Date.now() >= deadline) return undefined;
      try {
        await withTimeout(
          client.call({ ...call, blockNumber } as any),
          Math.min(
            MINED_FAILURE_REQUEST_TIMEOUT_MS,
            Math.max(1, deadline - Date.now()),
          ),
        );
        return REPLAY_SUCCESS;
      } catch (error) {
        if (replayHasContractData(error)) return error;
        if (round + 1 >= MINED_FAILURE_MAX_ROUNDS || Date.now() >= deadline)
          return undefined;
        await new Promise((resolve) =>
          setTimeout(
            resolve,
            Math.min(MINED_FAILURE_RETRY_PAUSE_MS, deadline - Date.now()),
          ),
        );
      }
    }
    return undefined;
  };
  const attempts = clients.map((client) => replayFromEndpoint(client));
  const pending = new Set(attempts);
  let sawSuccess = false;
  while (pending.size > 0 && Date.now() < deadline) {
    const result = await Promise.race(
      [...pending].map((attempt) =>
        attempt.then((value) => ({ attempt, value })),
      ),
    );
    pending.delete(result.attempt);
    if (result.value !== undefined && result.value !== REPLAY_SUCCESS)
      return result.value;
    if (result.value === REPLAY_SUCCESS) sawSuccess = true;
  }
  return sawSuccess ? REPLAY_SUCCESS : undefined;
}

async function minedFailureCause(
  receipt: Awaited<
    ReturnType<ReturnType<typeof getPublicClient>["getTransactionReceipt"]>
  >,
  hash: Hash,
): Promise<unknown | undefined> {
  const deadline = Date.now() + MINED_FAILURE_TOTAL_BUDGET_MS;
  try {
    const transaction = await findMinedTransaction(hash, deadline);
    if (!transaction) return undefined;
    if (
      receipt.gasUsed > 0n &&
      transaction.gas > 0n &&
      receipt.gasUsed * 100n >= transaction.gas * 99n
    )
      return new Error("The transaction ran out of gas.");
    const replayBudget = Math.max(1, deadline - Date.now());
    const firstDeadline = Date.now() + Math.floor(replayBudget / 2);
    const before = await replayMinedFailure(
      transaction,
      receipt.blockNumber - 1n,
      firstDeadline,
    );
    if (before !== undefined && before !== REPLAY_SUCCESS) return before;
    if (Date.now() >= deadline) return undefined;
    const atReceipt = await replayMinedFailure(
      transaction,
      receipt.blockNumber,
      deadline,
    );
    return atReceipt === REPLAY_SUCCESS ? undefined : atReceipt;
  } catch {
    return undefined;
  }
}

async function reconcileTransaction(hash: Hash): Promise<WaitForTxResult> {
  const client = getPublicClient();
  if ((await client.getChainId()) !== paxeerChain.id) {
    throw new Error("Wrong network for pending transaction recovery");
  }
  // Sender indexing is optional: receipt polling must not wait for it on
  // nodes whose transaction index trails committed receipts.
  void client
    .getTransaction({ hash })
    .then((transaction) => {
      if (!pendingTransactions.some((record) => record.hash === hash)) return;
      pendingTransactions = pendingTransactions.map((record) =>
        record.hash === hash
          ? { ...record, account: transaction.from }
          : record,
      );
      persistTransactions();
    })
    .catch((error: unknown) => {
      if (!isReceiptPendingError(error)) {
        log.warn(
          `Pending transaction sender lookup failed for ${hash}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });
  const deadline = Date.now() + RECEIPT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    let receipt: Awaited<
      ReturnType<typeof client.getTransactionReceipt>
    > | null = null;
    try {
      receipt = await client.getTransactionReceipt({ hash });
    } catch (error: unknown) {
      if (!isReceiptPendingError(error)) throw error;
    }
    if (receipt) {
      if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) {
        throw new Error("Pending transaction receipt hash mismatch");
      }
      if (receipt.status === "reverted") {
        recordObservedBlock(receipt.blockNumber);
        forgetTransaction(hash);
        const cause = await minedFailureCause(receipt, hash);
        throw new TransactionRevertedError(hash, cause);
      }
      if (receipt.status !== "success")
        throw new Error("Invalid transaction receipt status");
      recordObservedBlock(receipt.blockNumber);
      forgetTransaction(hash);
      return {
        status: "success",
        transactionHash: hash,
        blockNumber: receipt.blockNumber,
        logs: receipt.logs as readonly unknown[],
      };
    }
    await new Promise((resolve) =>
      setTimeout(resolve, RECEIPT_POLL_INTERVAL_MS),
    );
  }
  throw new Error(
    `Transaction timed out — not confirmed within ${RECEIPT_TIMEOUT_MS}ms (hash: ${hash})`,
  );
}

export function waitForTx(hash: Hash): Promise<WaitForTxResult> {
  recordTransactionBroadcast(hash);
  const existing = receiptWaits.get(hash);
  if (existing) return existing;
  const waiting = reconcileTransaction(hash).finally(() => {
    receiptWaits.delete(hash);
  });
  receiptWaits.set(hash, waiting);
  return waiting;
}
