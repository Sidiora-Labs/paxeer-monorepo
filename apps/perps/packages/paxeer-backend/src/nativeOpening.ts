import {
  decodeEventLog,
  formatUnits,
  type Address,
  type Hash,
  type ContractFunctionReturnType,
} from "viem";
import { paxeerChain } from "./core/chain";
import { getConnectedAddress, getPublicClient } from "./core/viem/clients";
import { getNativeSnapshot } from "./runtime";
import { PerpsPrecompileABI } from "./core/network/abi/PerpsPrecompile";
import { PRECOMPILES } from "./core/network/precompiles";
import {
  buildGetUserPositionIds,
  buildGetPositionDetails,
  buildGetAccount,
} from "./core/perps/calls";
import { traderFacingError } from "./core/perps/traderFacingError";
import { classifyError, precompileErrorName } from "./core/errors/classify";
import { usePerpsOrders } from "./hooks/perps/usePerpsOrders";
import {
  readContract,
  waitForTx,
  type WaitForTxResult,
} from "./hooks/perps/useContract";

type Step = "approve" | "deposit" | "order";
type Evidence = {
  nonce: number;
  positions: string;
  orders: string;
  collateral: string;
};
type Intent = {
  symbol: string;
  market: string;
  requested: string;
  isLong: boolean;
  fixed: boolean;
};
type Pending = Intent & {
  step: Step;
  before: Evidence;
  hash?: Hash;
  id?: string;
};
export type OpeningResult = Intent & {
  hash: Hash;
  id: string;
  filled: string;
  remaining: string;
  active: boolean;
};
type Journal = {
  pending?: Pending;
  results: OpeningResult[];
  stopped?: Step | "refused";
};
export type OpeningState = Journal & {
  changed?: (keyof Evidence)[];
  observed?: Evidence;
};
export type OpeningTracker = {
  before: (
    account: Address,
    method: string,
    validate?: () => Promise<void>,
  ) => Promise<void>;
  broadcast: (hash: Hash) => void;
  confirmed: () => void;
};

const journalKey = (owner: Address) =>
  "paxeer:pending-transactions:v1:opening:" +
  paxeerChain.id +
  ":" +
  owner.toLowerCase();
export const openingEvent = "paxeer:opening";
const busy = () =>
  traderFacingError(
    "Check the previous wallet request before placing another order.",
  );

function checkAccount(owner: Address) {
  const state = getNativeSnapshot();
  if (
    state.chainId !== paxeerChain.id ||
    state.address?.toLowerCase() !== owner.toLowerCase() ||
    getConnectedAddress()?.toLowerCase() !== owner.toLowerCase()
  )
    throw traderFacingError(
      "Wallet or network changed. Review the order again.",
    );
}

function read(owner: Address): Journal {
  const raw = window.localStorage.getItem(journalKey(owner));
  if (!raw) return { results: [] };
  const value = JSON.parse(raw);
  if (!Array.isArray(value?.results)) throw busy();
  return value;
}

function save(owner: Address, value: Journal) {
  window.localStorage.setItem(journalKey(owner), JSON.stringify(value));
  window.dispatchEvent(new Event(openingEvent));
}

// A Web Lock covers the live wallet prompt. A durable record survives destruction
// of the browsing context, which releases that lock even with a prompt pending.
async function exclusive<T>(owner: Address, run: () => Promise<T>) {
  if (!navigator.locks)
    throw traderFacingError(
      "Use a secure browser with wallet recovery support.",
    );
  return navigator.locks.request(
    journalKey(owner),
    { ifAvailable: true },
    async (lock) => {
      if (!lock) throw busy();
      checkAccount(owner);
      return run();
    },
  );
}

async function emptyAccount<T>(value: Promise<T>, fallback: T) {
  try {
    return await value;
  } catch (error) {
    if (precompileErrorName(error) === "PerpsNoAccount") return fallback;
    throw error;
  }
}

async function evidence(owner: Address): Promise<Evidence> {
  const api = usePerpsOrders();
  const [nonce, positions, orders, account] = await Promise.all([
    getPublicClient().getTransactionCount({
      address: owner,
      blockTag: "pending",
    }),
    emptyAccount(
      readContract(buildGetUserPositionIds(owner)) as Promise<
        readonly bigint[]
      >,
      [],
    ),
    emptyAccount(api.getUserOrderIds(owner), []),
    emptyAccount(
      readContract(buildGetAccount(owner)) as Promise<{
        collateral: bigint;
      } | null>,
      null,
    ),
  ]);
  const [sizes, fills] = await Promise.all([
    Promise.all(
      positions.map(async (id) => {
        const row = (await readContract(buildGetPositionDetails(id))) as {
          sizeBase: bigint;
        };
        return id + "/" + row.sizeBase;
      }),
    ),
    Promise.all(
      orders.map(async (id) => {
        const row = (await api.getOrderDetails(id)) as { filledBase: bigint };
        return id + "/" + row.filledBase;
      }),
    ),
  ]);
  checkAccount(owner);
  return {
    nonce,
    positions: sizes.sort().join(","),
    orders: fills.sort().join(","),
    collateral: String(account?.collateral ?? 0n),
  };
}

function receiptId(owner: Address, item: Pending, receipt: WaitForTxResult) {
  for (const log of receipt.logs as {
    address: string;
    data: Hash;
    topics: [Hash, ...Hash[]];
  }[]) {
    if (log.address?.toLowerCase() !== PRECOMPILES.perps.toLowerCase())
      continue;
    try {
      const event = decodeEventLog({
        abi: PerpsPrecompileABI,
        data: log.data,
        topics: log.topics,
      });
      const args = event.args as Record<string, unknown>;
      if (String(args.marketId) !== item.market) continue;
      if (
        event.eventName === "OrderPlaced" &&
        String(args.user).toLowerCase() === owner.toLowerCase() &&
        args.isLong === item.isLong
      )
        return String(args.orderId);
      if (
        event.eventName === "Fill" &&
        String(args.taker).toLowerCase() === owner.toLowerCase() &&
        args.takerOrderId
      )
        return String(args.takerOrderId);
    } catch {
      /* Other venue events are unrelated. */
    }
  }
}

async function details(
  owner: Address,
  item: Intent,
  hash: Hash,
  id: string,
): Promise<OpeningResult> {
  const api = usePerpsOrders();
  const [row, summary] = await Promise.all([
    api.getOrderDetails(BigInt(id)) as Promise<
      ContractFunctionReturnType<
        typeof PerpsPrecompileABI,
        "view",
        "getOrderDetails"
      >
    >,
    api.getOrder(BigInt(id)) as Promise<readonly unknown[]>,
  ]);
  if (
    row.user.toLowerCase() !== owner.toLowerCase() ||
    String(row.orderId) !== id ||
    String(row.marketId) !== item.market ||
    row.isLong !== item.isLong ||
    row.sizeBase <= 0n ||
    row.filledBase > row.sizeBase ||
    typeof summary[10] !== "boolean"
  )
    throw busy();
  const active = summary[10] && row.sizeBase > row.filledBase;
  return {
    symbol: item.symbol,
    market: item.market,
    isLong: item.isLong,
    fixed: item.fixed,
    requested: item.requested,
    hash,
    id,
    filled: formatUnits(row.filledBase, 18),
    remaining: formatUnits(active ? row.sizeBase - row.filledBase : 0n, 18),
    active,
  };
}

async function settle(
  owner: Address,
  journal: Journal,
  receipt: WaitForTxResult,
) {
  const pending = journal.pending!;
  if (pending.hash?.toLowerCase() !== receipt.transactionHash.toLowerCase())
    throw busy();
  let outcome: OpeningResult | undefined;
  if (pending.step === "order") {
    const id = pending.id ?? receiptId(owner, pending, receipt);
    if (id) {
      pending.id = id;
      save(owner, journal);
      outcome = await details(owner, pending, receipt.transactionHash, id);
      journal.results = [
        outcome,
        ...journal.results.filter(
          (result) => result.active && result.id !== id,
        ),
      ];
    } else if (pending.fixed) throw busy();
  } else journal.stopped = pending.step;
  journal.pending = undefined;
  save(owner, journal);
  return outcome;
}

function newJournal(owner: Address) {
  const journal = read(owner);
  if (journal.pending) throw busy();
  return journal;
}

export async function guardOpening<T>(
  owner: Address,
  intent: Intent,
  run: (
    tracker: OpeningTracker,
    finish: (receipt: WaitForTxResult) => Promise<OpeningResult | undefined>,
  ) => Promise<T>,
) {
  return exclusive(owner, async () => {
    const journal = newJournal(owner);
    const tracker: OpeningTracker = {
      async before(account, method, validate) {
        if (account.toLowerCase() !== owner.toLowerCase()) throw busy();
        checkAccount(owner);
        const [before] = await Promise.all([evidence(owner), validate?.()]);
        checkAccount(owner);
        const step =
          method === "approve" || method === "deposit" ? method : "order";
        journal.pending = { ...intent, step, before };
        journal.stopped = undefined;
        save(owner, journal);
      },
      broadcast(hash) {
        journal.pending!.hash = hash;
        save(owner, journal);
      },
      confirmed() {
        journal.stopped =
          journal.pending?.step === "deposit" ? "deposit" : undefined;
        journal.pending = undefined;
        save(owner, journal);
      },
    };
    try {
      return await run(tracker, (receipt) => settle(owner, journal, receipt));
    } catch (error) {
      if (
        journal.pending &&
        ((error instanceof Error &&
          error.name === "TransactionRevertedError") ||
          (!journal.pending.hash &&
            (classifyError(error).code === "WALLET_USER_REJECTED" ||
              (error as { submissionPhase?: string })?.submissionPhase ===
                "preflight")))
      ) {
        journal.pending = undefined;
        journal.stopped = "refused";
        save(owner, journal);
      }
      throw error;
    } finally {
      // Update the current tab even on a lost wallet response.
      window.dispatchEvent(new Event(openingEvent));
    }
  });
}

export function openingState(owner: Address): OpeningState {
  return read(owner);
}

export async function recoverOpening(
  owner: Address,
  reviewed?: OpeningState,
): Promise<OpeningState> {
  return exclusive(owner, async () => {
    const journal = read(owner);
    const pending = journal.pending;
    if (pending && !pending.hash) {
      const now = await evidence(owner);
      const changed = (Object.keys(now) as (keyof Evidence)[]).filter(
        (key) => now[key] !== pending.before[key],
      );
      if (
        reviewed?.changed &&
        JSON.stringify(reviewed.pending) === JSON.stringify(pending) &&
        JSON.stringify(reviewed.observed) === JSON.stringify(now)
      ) {
        journal.pending = undefined;
        save(owner, journal);
        return journal;
      }
      return { ...journal, changed, observed: now };
    }
    if (pending?.hash) {
      try {
        const receipt = await waitForTx(pending.hash);
        await settle(owner, journal, receipt);
      } catch (error) {
        if (
          !(error instanceof Error && error.name === "TransactionRevertedError")
        )
          throw error;
        journal.pending = undefined;
        journal.stopped = "refused";
        save(owner, journal);
      }
    } else {
      const next = await Promise.all(
        journal.results.map((result) =>
          result.active
            ? details(owner, result, result.hash, result.id)
            : result,
        ),
      );
      if (JSON.stringify(next) !== JSON.stringify(journal.results)) {
        journal.results = next;
        save(owner, journal);
      }
    }
    return journal;
  });
}
