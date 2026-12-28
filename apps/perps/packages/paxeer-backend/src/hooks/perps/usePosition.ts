import { assertAvailable, contractAction } from "../../region";
import { writeContract } from "./regionWrite";
import type { Address } from "viem";

import {
  makeError,
  precompileErrorName,
} from "@paxeer-network/paxeer-backend/core/errors/classify";
import { PerpsPrecompileABI } from "@paxeer-network/paxeer-backend/core/network/abi/PerpsPrecompile";
import { PRECOMPILES } from "@paxeer-network/paxeer-backend/core/network/precompiles";
import {
  buildGetPosition,
  buildGetPositionDetails,
  buildGetUserPositionIds,
  type OpenPositionInput,
} from "@paxeer-network/paxeer-backend/core/perps/calls";
import {
  COLLATERAL_TOKENS,
  erc20Abi,
} from "@paxeer-network/paxeer-backend/core/perps/config";
import {
  planAddSize,
  planClose,
  planCollateral,
  planOpen,
  planPartialClose,
  positionFromTuple,
  type AllowanceSource,
  type PositionRecord,
  type PositionTuple,
  type WritePlan,
} from "@paxeer-network/paxeer-backend/core/perps/positionWrites";
import { getConnectedAddress } from "@paxeer-network/paxeer-backend/core/viem/clients";
import { SPOT_NATIVE_TOKENS } from "@paxeer-network/paxeer-backend/hooks/spot/useSpotApprovals";
import { getAllowance } from "./useAccount";
import {
  actionReadContract,
  readContract,
  waitForTx,
  type WaitForTxResult,
} from "./useContract";
import { useQuoter } from "./useQuoter";

const USDL: Address = COLLATERAL_TOKENS.usdl.address;
const CLOSE_TOLERANCE_BPS = 100;

function connectedAccount(): Address {
  const account = getConnectedAddress();
  if (!account) throw makeError("WALLET_NOT_CONNECTED", "perps.position");
  return account;
}

/** The USDL allowance of the connected account to 0x1015, the planners' approval step. */
export function perpsAllowanceSource(): AllowanceSource {
  const account = connectedAccount();
  return { allowance: () => getAllowance(account), native: SPOT_NATIVE_TOKENS };
}

/** Send each step of a plan in order and wait for its receipt; returns the receipt of the last call. */
export async function sendPlan(
  plan: WritePlan,
  opening?: import("../../nativeOpening").OpeningTracker,
): Promise<WaitForTxResult> {
  for (const step of plan) assertAvailable(contractAction(step));
  let receipt: WaitForTxResult | undefined;
  for (const step of plan) {
    const hash =
      step.functionName === "approve"
        ? await writeContract({ ...step, abi: erc20Abi })
        : await writeContract(opening ? { ...step, opening } : step);
    receipt = await waitForTx(hash);
  }
  if (!receipt) throw new Error("perpetuals plan sent no transaction");
  return receipt;
}

export function usePosition() {
  const quoter = useQuoter();

  async function getPosition(positionId: bigint): Promise<PositionTuple> {
    return (await actionReadContract(
      buildGetPosition(positionId),
    )) as PositionTuple;
  }

  async function getPositionRecord(
    positionId: bigint,
  ): Promise<PositionRecord> {
    return positionFromTuple(await getPosition(positionId));
  }

  /** Take-profit, stop-loss and liquidation price of a position. */
  async function getPositionDetails(positionId: bigint) {
    return actionReadContract(buildGetPositionDetails(positionId));
  }

  async function getUserPositionIds(
    account: Address,
  ): Promise<readonly bigint[]> {
    return (await readContract(
      buildGetUserPositionIds(account),
    )) as readonly bigint[];
  }

  async function getOpenInterest(marketId: bigint) {
    return readContract({
      address: PRECOMPILES.perps,
      abi: PerpsPrecompileABI,
      functionName: "getOpenInterest",
      args: [marketId],
    });
  }

  async function getPositionCollateralToken(
    positionId: bigint,
  ): Promise<Address> {
    return (await getPositionRecord(positionId)).collateralToken;
  }

  async function openPosition(
    input: OpenPositionInput,
    opening?: import("../../nativeOpening").OpeningTracker,
  ) {
    return sendPlan(await planOpen(input), opening);
  }

  /** Close the whole position at the quoteClosePosition exit price bound. */
  async function getClosePlan(positionId: bigint, slippageBps?: number) {
    const [position, quoted] = await Promise.all([
      getPositionRecord(positionId),
      quoter.quoteClosePosition(positionId).then(
        ({ exitPrice }) => ({ exitPrice }),
        (error: unknown) => ({ error }),
      ),
    ]);
    if (!position.active) throw new Error(`Inactive position: ${positionId}`);
    if ("exitPrice" in quoted)
      return planClose({
        positionId,
        isLong: position.isLong,
        exitPrice: quoted.exitPrice,
        slippageBps,
      });
    if (precompileErrorName(quoted.error) !== "PerpsSlippageExceeded")
      throw quoted.error;
    const market = await quoter.quoteMarket(position.marketId);
    return planClose({
      positionId,
      isLong: position.isLong,
      exitPrice: market.markPrice,
      slippageBps: slippageBps ?? CLOSE_TOLERANCE_BPS,
    });
  }

  async function closePosition(positionId: bigint, slippageBps?: number) {
    return sendPlan(await getClosePlan(positionId, slippageBps));
  }

  /** Close `closeSizeUsd` (18 decimals) at the quotePartialClose exit price bound. */
  async function partialClose(
    positionId: bigint,
    closeSizeUsd: bigint,
    slippageBps?: number,
  ) {
    const position = await getPositionRecord(positionId);
    let exitPrice: bigint;
    let usedFallback = false;
    try {
      ({ exitPrice } = await quoter.quotePartialClose(
        positionId,
        closeSizeUsd,
      ));
    } catch (error) {
      if (precompileErrorName(error) !== "PerpsSlippageExceeded") throw error;
      const market = await quoter.quoteMarket(position.marketId);
      exitPrice = market.markPrice;
      usedFallback = true;
    }
    return sendPlan(
      planPartialClose({
        positionId,
        isLong: position.isLong,
        closeSizeUsd,
        exitPrice,
        slippageBps: usedFallback
          ? (slippageBps ?? CLOSE_TOLERANCE_BPS)
          : slippageBps,
      }),
    );
  }

  /** `amount` in USDL base units. */
  async function addCollateral(positionId: bigint, amount: bigint) {
    return sendPlan(
      await planCollateral(
        { action: "add", positionId, amount },
        perpsAllowanceSource(),
      ),
    );
  }

  /** `amount` in USDL base units. */
  async function removeCollateral(positionId: bigint, amount: bigint) {
    return sendPlan(
      await planCollateral(
        { action: "remove", positionId, amount },
        perpsAllowanceSource(),
      ),
    );
  }

  /** Grow the position on its market and side; `additionalCollateral` in USDL base units, leverage at 18 decimals. */
  async function addSize(
    positionId: bigint,
    additionalCollateral: bigint,
    leverage: bigint,
  ) {
    const position = await getPositionRecord(positionId);
    const quote = await quoter.quoteOpenPosition({
      marketId: position.marketId,
      collateralToken: USDL,
      collateralAmount: additionalCollateral,
      leverage,
      isLong: position.isLong,
    });
    return sendPlan(
      await planAddSize({
        position: { marketId: position.marketId, isLong: position.isLong },
        additionalCollateral,
        leverage,
        quote,
      }),
    );
  }

  return {
    getPosition,
    getPositionRecord,
    getClosePlan,
    getPositionDetails,
    getUserPositionIds,
    getOpenInterest,
    getPositionCollateralToken,
    openPosition,
    closePosition,
    partialClose,
    addCollateral,
    removeCollateral,
    addSize,
  };
}
