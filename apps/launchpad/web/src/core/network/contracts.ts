import { CORE_DEPLOYMENT, assertActiveApprovalSpender } from './deployment';
import {
  useReadContract,
  useWriteContract,
  useWatchContractEvent,
} from 'wagmi';

import RouterAbi from './abis/Router.json';
import QuoterAbi from './abis/Quoter.json';
import FeesRouterAbi from './abis/FeesRouter.json';
import OpticalRegistryAbi from './abis/OpticalRegistry.json';
import { BaseError, ContractFunctionZeroDataError, parseAbi } from 'viem';
import { transientRetry } from '../transient-retry';

export const ROUTER_ADDRESS = CORE_DEPLOYMENT.router;
export const QUOTER_ADDRESS = CORE_DEPLOYMENT.quoter;
export const FEES_ROUTER_ADDRESS = CORE_DEPLOYMENT.feesRouter;
export const OPTICAL_REGISTRY_ADDRESS = CORE_DEPLOYMENT.opticalRegistry;
export const USDL_ADDRESS = CORE_DEPLOYMENT.usdl;
export const PROTOCOL_CONFIG_ADDRESS = CORE_DEPLOYMENT.protocolConfig;
export const LAUNCHPAD_ADDRESS = CORE_DEPLOYMENT.launchpadPrecompile;
export const CHAIN_LAUNCH_ABI = parseAbi([
  'function launchChain(string name,string symbol,uint8 feeStrategy,address optical,string chainName,uint64 gasAllowance,uint64 byteAllowance,uint16 feeShareBps) payable returns (address tokenAddr,address poolAddr,uint256 nftId,uint32 chain,uint64 chainId)',
  'function launchedChain(uint32 chain) view returns (uint32 registryNumber,uint64 chainId,address pool,address token,uint256 nftId,address creator,uint64 blockNumber)',
  'function launchedChainOfPool(address pool) view returns (uint32)',
  'function homeChainOf(address pool) view returns (uint64)',
  'function chainRevenueEpoch(uint32 chain,uint64 epoch) view returns (uint32 registryNumber,uint64 epochNumber,uint256 epochAmount,uint64 snapshotBlock,uint256 eligibleSupply,uint256 claimedTotal,uint64 openedAt)',
  'function chainRevenueClaimable(uint32 chain,uint64 epoch,address holder) view returns (uint256)',
  'function claimChainRevenue(uint32 chain,uint64 epoch) returns (uint256)',
  'function claimChainRevenueBatch(uint32 chain,uint64[] epochs) returns (uint256)',
  'function openChainRevenueEpoch(uint32 chain) returns (uint64,uint256)',
  'event ChainLaunched(uint32 indexed chain,address indexed pool,address indexed token,uint64 chainId,uint256 nftId,address creator,uint256 timestamp,uint256 blockNumber)',
  'event ChainRevenueEpochOpened(uint32 indexed chain,uint64 indexed epoch,uint256 epochAmount,uint64 snapshotBlock,uint256 eligibleSupply,uint256 timestamp,uint256 blockNumber)',
  'event ChainRevenueClaimed(uint32 indexed chain,uint64 indexed epoch,address indexed holder,uint256 amount,uint256 timestamp,uint256 blockNumber)',
  'error AlreadyClaimed()',
  'error ZeroAmount()',
  'error NotLaunchedChain()',
]);

const ERC20_ABI = [
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint8' }] },
] as const;

const PROTOCOL_CONFIG_ABI = [
  { type: 'function', name: 'creationFee', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
] as const;

// ── ERC20 hooks ─────────────────────────────────────────────

export function erc20ApprovalRequest(args: { token: `0x${string}`; spender: `0x${string}`; amount: bigint }) {
  assertActiveApprovalSpender(args.spender);
  return { chainId: CORE_DEPLOYMENT.chainId, address: args.token, abi: ERC20_ABI,
    functionName: 'approve', args: [args.spender, args.amount] } as const;
}

export function useWriteErc20Approve() {
  const result = useWriteContract({ mutation: { onMutate: (variables) => {
    const spender = Array.isArray(variables.args) ? variables.args[0] : undefined;
    if (typeof spender !== 'string') throw new Error('Invalid approval spender');
    assertActiveApprovalSpender(spender);
  } } });
  const write = (args: { token: `0x${string}`; spender: `0x${string}`; amount: bigint }) =>
    result.writeContract(erc20ApprovalRequest(args));
  return { ...result, write };
}

export function useReadErc20Allowance(args: { token: `0x${string}`; owner: `0x${string}`; spender: `0x${string}` }, enabled = true) {
  return useReadContract({
    address: args.token,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [args.owner, args.spender],
    query: { staleTime: 0, enabled },
  });
}

export function useReadErc20Balance(args: { token: `0x${string}`; account: `0x${string}` }) {
  return useReadContract({
    address: args.token,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: [args.account],
    query: { staleTime: 0 },
  });
}

export function useReadErc20Decimals(args: { token: `0x${string}` }) {
  return useReadContract({
    address: args.token,
    abi: ERC20_ABI,
    functionName: 'decimals',
  });
}

export function useReadCreationFee() {
  return useReadContract({
    address: PROTOCOL_CONFIG_ADDRESS,
    abi: PROTOCOL_CONFIG_ABI,
    functionName: 'creationFee',
  });
}

// ── Router hooks ────────────────────────────────────────────

export function useWriteRouterCreateMarket() {
  const result = useWriteContract();
  const write = (args: {
    name: string;
    symbol: string;
    feeStrategy: number;
    optical: `0x${string}`;
  }) =>
    result.writeContract({
      chainId: 125,
      address: ROUTER_ADDRESS,
      abi: RouterAbi as any,
      functionName: 'createMarket',
      args: [args.name, args.symbol, args.feeStrategy, args.optical],
    });
  return { ...result, write };
}

export function useWriteRouterBuy() {
  const result = useWriteContract();
  const write = (args: {
    pool: `0x${string}`;
    usdlAmountIn: bigint;
    minTokensOut: bigint;
    deadline: bigint;
  }) =>
    result.writeContract({
      chainId: 125,
      address: ROUTER_ADDRESS,
      abi: RouterAbi as any,
      functionName: 'buy',
      args: [args.pool, args.usdlAmountIn, args.minTokensOut, args.deadline],
    });
  return { ...result, write };
}

export function useWriteRouterSell() {
  const result = useWriteContract();
  const write = (args: {
    pool: `0x${string}`;
    tokenAmountIn: bigint;
    minUsdlOut: bigint;
    deadline: bigint;
  }) =>
    result.writeContract({
      chainId: 125,
      address: ROUTER_ADDRESS,
      abi: RouterAbi as any,
      functionName: 'sell',
      args: [args.pool, args.tokenAmountIn, args.minUsdlOut, args.deadline],
    });
  return { ...result, write };
}

export function useWriteRouterMulticall() {
  const result = useWriteContract();
  const write = (args: { data: readonly `0x${string}`[] }) =>
    result.writeContract({
      chainId: 125,
      address: ROUTER_ADDRESS,
      abi: RouterAbi as any,
      functionName: 'multicall',
      args: [args.data],
    });
  return { ...result, write };
}

export function useWriteRouterSwapTokenForToken() {
  const result = useWriteContract();
  const write = (args: {
    tokenIn: `0x${string}`;
    tokenOut: `0x${string}`;
    amountIn: bigint;
    minAmountOut: bigint;
    deadline: bigint;
  }) =>
    result.writeContract({
      chainId: 125,
      address: ROUTER_ADDRESS,
      abi: RouterAbi as any,
      functionName: 'swapTokenForToken',
      args: [args.tokenIn, args.tokenOut, args.amountIn, args.minAmountOut, args.deadline],
    });
  return { ...result, write };
}

export function useWatchRouterMarketCreated(config: {
  onLogs: (logs: Array<{
    args: { token: `0x${string}`; pool: `0x${string}`; creator: `0x${string}`; nftId: bigint };
    blockNumber: bigint;
    transactionHash: `0x${string}`;
  }>) => void;
  enabled?: boolean;
}) {
  return useWatchContractEvent({
    address: ROUTER_ADDRESS,
    abi: RouterAbi as any,
    eventName: 'MarketCreated',
    onLogs: config.onLogs as any,
    enabled: config.enabled,
  });
}

// ── Quoter hooks ────────────────────────────────────────────

export function useReadQuoterGetPoolsByCreator(
  args: { creator: `0x${string}` },
) {
  return useReadContract({
    chainId: CORE_DEPLOYMENT.chainId,
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'getPoolsByCreator',
    args: [args.creator],
  });
}

export function useReadQuoterQuoteExactInput(
  args: { pool: `0x${string}`; amountIn: bigint; isBuy: boolean },
) {
  return useReadContract({
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'quoteExactInput',
    args: [args.pool, args.amountIn, args.isBuy],
  });
}

export function useReadQuoterGetPoolStats(
  args: { pool: `0x${string}` },
) {
  return useReadContract({
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'getPoolStats',
    args: [args.pool],
  });
}

export function useReadQuoterGetPoolPrice(
  args: { pool: `0x${string}` },
) {
  return useReadContract({
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'getPoolPrice',
    args: [args.pool],
  });
}

export function useReadQuoterGetMarketCap(
  args: { pool: `0x${string}` },
) {
  return useReadContract({
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'getMarketCap',
    args: [args.pool],
  });
}

export function useReadQuoterQuoteMultihop(
  args: { tokenIn: `0x${string}`; tokenOut: `0x${string}`; amountIn: bigint },
  enabled = true,
) {
  return useReadContract({
    chainId: CORE_DEPLOYMENT.chainId,
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'quoteMultihop',
    args: [args.tokenIn, args.tokenOut, args.amountIn],
    query: { enabled },
  });
}

export function useReadQuoterGetAllPools(
  args: { offset: bigint; limit: bigint },
) {
  return useReadContract({
    address: QUOTER_ADDRESS,
    abi: QuoterAbi as any,
    functionName: 'getAllPools',
    args: [args.offset, args.limit],
  });
}

// ── NFT ERC721Enumerable ABI (subset) ──────────────────────

const ERC721_ENUMERABLE_ABI = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'tokenOfOwnerByIndex', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }, { name: 'index', type: 'uint256' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }] },
] as const;

// ── FeesRouter hooks ────────────────────────────────────────

export function useReadFeesRouterNftContract() {
  return useReadContract({
    address: FEES_ROUTER_ADDRESS,
    abi: FeesRouterAbi as any,
    functionName: 'nftContract',
  });
}

export function useReadNftBalanceOf(args: { nft: `0x${string}`; owner: `0x${string}` }) {
  return useReadContract({
    address: args.nft,
    abi: ERC721_ENUMERABLE_ABI,
    functionName: 'balanceOf',
    args: [args.owner],
    query: { enabled: !!args.nft && args.nft !== '0x0000000000000000000000000000000000000000' },
  });
}

export function useReadNftTokenOfOwnerByIndex(args: { nft: `0x${string}`; owner: `0x${string}`; index: bigint }) {
  return useReadContract({
    address: args.nft,
    abi: ERC721_ENUMERABLE_ABI,
    functionName: 'tokenOfOwnerByIndex',
    args: [args.owner, args.index],
    query: { enabled: !!args.nft && args.nft !== '0x0000000000000000000000000000000000000000' },
  });
}

export function useSimulateClaimFees(args: { nftId: bigint; enabled?: boolean }) {
  return useReadContract({
    address: FEES_ROUTER_ADDRESS,
    abi: FeesRouterAbi as any,
    functionName: 'claimFees',
    args: [args.nftId],
    query: { enabled: args.enabled !== false },
  });
}

export function useWriteFeesRouterClaimFees() {
  const result = useWriteContract();
  const write = (args: { nftId: bigint }) =>
    result.writeContract({
      chainId: 125,
      address: FEES_ROUTER_ADDRESS,
      abi: FeesRouterAbi as any,
      functionName: 'claimFees',
      args: [args.nftId],
    });
  return { ...result, write };
}

export function useWriteFeesRouterClaimAirdrop() {
  const result = useWriteContract();
  const write = (args: { nftId: bigint }) =>
    result.writeContract({
      chainId: 125,
      address: FEES_ROUTER_ADDRESS,
      abi: FeesRouterAbi as any,
      functionName: 'claimAirdrop',
      args: [args.nftId],
    });
  return { ...result, write };
}

export { ERC721_ENUMERABLE_ABI, FeesRouterAbi };

// ── OpticalRegistry hooks ───────────────────────────────────

const registryRetry = transientRetry(1);

export function retryOpticalRead(attempt: number, error: Error) {
  // An empty result means the configured address has no matching view.
  // Repeating it a second later cannot load the preset list.
  if (error instanceof BaseError && error.walk(cause => cause instanceof ContractFunctionZeroDataError)) return false;
  return registryRetry.retry(attempt, error);
}

export function useReadOpticalRegistryGetAllOpticals(
  args: { offset: bigint; limit: bigint },
) {
  return useReadContract({
    chainId: CORE_DEPLOYMENT.chainId,
    address: OPTICAL_REGISTRY_ADDRESS,
    abi: OpticalRegistryAbi as any,
    functionName: 'getAllOpticals',
    args: [args.offset, args.limit],
    query: { retry: retryOpticalRead },
  });
}

export function useReadOpticalRegistryGetOpticalMetadata(
  args: { optical: `0x${string}` },
) {
  return useReadContract({
    chainId: CORE_DEPLOYMENT.chainId,
    address: OPTICAL_REGISTRY_ADDRESS,
    abi: OpticalRegistryAbi as any,
    functionName: 'getOpticalMetadata',
    args: [args.optical],
    query: { retry: retryOpticalRead },
  });
}
