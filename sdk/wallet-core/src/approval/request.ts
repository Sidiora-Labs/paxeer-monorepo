import { ethers } from 'ethers';

export interface ConfirmRequest {
  method: string;
  params: readonly unknown[];
}

export interface WalletTransaction {
  to?: `0x${string}`;
  value?: bigint;
  data?: `0x${string}`;
  gas?: bigint;
  gasPrice?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce?: number;
  chainId?: number;
}

export class ApprovalRejectedError extends Error {
  readonly code = 4001;

  constructor(message = 'The user rejected the request.') {
    super(message);
    this.name = 'ApprovalRejectedError';
  }
}

export type ApprovalFacts =
  | {
      readonly kind: 'transaction';
      readonly account: string;
      readonly to: string | null;
      readonly value: bigint;
      readonly data: string;
      readonly chainId: number;
      readonly gasLimit?: bigint;
      readonly gasPrice?: bigint;
      readonly maxFeePerGas?: bigint;
      readonly maxPriorityFeePerGas?: bigint;
      readonly nonce?: bigint;
    }
  | { readonly kind: 'message'; readonly account: string; readonly bytes: string }
  | { readonly kind: 'typed-data'; readonly account: string; readonly payload: unknown };

export type ReviewedRequest =
  | {
      readonly kind: 'transaction';
      readonly account: string;
      readonly transaction: WalletTransaction;
    }
  | { readonly kind: 'message'; readonly account: string; readonly message: string };

function address(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value);
}

function quantity(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value);
}

function bytes(value: unknown): value is string {
  return typeof value === 'string' && /^0x(?:[0-9a-f]{2})*$/i.test(value);
}

export function approvalFacts(request: ConfirmRequest): ApprovalFacts | null {
  const { method, params } = request;
  if (!Array.isArray(params)) return null;
  if (method === 'eth_sendTransaction') {
    if (params.length !== 1) return null;
    const tx: unknown = params[0];
    if (!tx || typeof tx !== 'object' || Array.isArray(tx)) return null;
    const {
      from,
      to,
      value = '0x0',
      data = '0x',
      chainId,
      gas,
      gasLimit,
      gasPrice,
      maxFeePerGas,
      maxPriorityFeePerGas,
      nonce,
    } = tx as Record<string, unknown>;
    if (gas !== undefined && gasLimit !== undefined) return null;
    if (
      gasPrice !== undefined &&
      (maxFeePerGas !== undefined || maxPriorityFeePerGas !== undefined)
    )
      return null;
    for (const field of [gas, gasLimit, gasPrice, maxFeePerGas, maxPriorityFeePerGas, nonce]) {
      if (field !== undefined && !quantity(field)) return null;
    }
    if (!address(from) || (to !== undefined && !address(to))) return null;
    if (!quantity(value) || !quantity(chainId) || !bytes(data)) return null;
    const chain = Number(BigInt(chainId));
    if (!Number.isSafeInteger(chain) || chain <= 0) return null;
    return {
      kind: 'transaction',
      account: from,
      to: to ?? null,
      value: BigInt(value),
      data,
      chainId: chain,
      gasLimit:
        gas === undefined && gasLimit === undefined
          ? undefined
          : BigInt((gas ?? gasLimit) as string),
      gasPrice: gasPrice === undefined ? undefined : BigInt(gasPrice as string),
      maxFeePerGas: maxFeePerGas === undefined ? undefined : BigInt(maxFeePerGas as string),
      maxPriorityFeePerGas:
        maxPriorityFeePerGas === undefined ? undefined : BigInt(maxPriorityFeePerGas as string),
      nonce: nonce === undefined ? undefined : BigInt(nonce as string),
    };
  }
  if (method === 'personal_sign') {
    if (params.length !== 2 || !bytes(params[0]) || !address(params[1])) return null;
    return { kind: 'message', account: params[1], bytes: params[0] };
  }
  if (method === 'eth_signTypedData_v4') {
    if (params.length !== 2 || !address(params[0]) || typeof params[1] !== 'string') return null;
    try {
      return { kind: 'typed-data', account: params[0], payload: JSON.parse(params[1]) as unknown };
    } catch {
      return null;
    }
  }
  return null;
}

export function reviewedFacts(review: ReviewedRequest): ApprovalFacts | null {
  if (review.kind === 'message') {
    return approvalFacts({
      method: 'personal_sign',
      params: [ethers.hexlify(new TextEncoder().encode(review.message)), review.account],
    });
  }
  const tx = review.transaction;
  if (
    tx.chainId === undefined ||
    !Number.isSafeInteger(tx.chainId) ||
    tx.chainId <= 0 ||
    (tx.gasPrice !== undefined && typeof tx.gasPrice !== 'bigint') ||
    [tx.value, tx.gas, tx.gasPrice, tx.maxFeePerGas, tx.maxPriorityFeePerGas].some(
      (field) => field !== undefined && field < 0n
    ) ||
    (tx.nonce !== undefined && (!Number.isSafeInteger(tx.nonce) || tx.nonce < 0))
  )
    return null;
  return approvalFacts({
    method: 'eth_sendTransaction',
    params: [
      {
        from: review.account,
        to: tx.to,
        value: ethers.toQuantity(tx.value ?? 0n),
        data: tx.data,
        chainId: ethers.toQuantity(tx.chainId),
        gas: tx.gas === undefined ? undefined : ethers.toQuantity(tx.gas),
        gasPrice: tx.gasPrice === undefined ? undefined : ethers.toQuantity(tx.gasPrice),
        maxFeePerGas:
          tx.maxFeePerGas === undefined ? undefined : ethers.toQuantity(tx.maxFeePerGas),
        maxPriorityFeePerGas:
          tx.maxPriorityFeePerGas === undefined
            ? undefined
            : ethers.toQuantity(tx.maxPriorityFeePerGas),
        nonce: tx.nonce === undefined ? undefined : ethers.toQuantity(tx.nonce),
      },
    ],
  });
}

export function registrationCovers(registration: ApprovalFacts, request: ApprovalFacts): boolean {
  if (registration.account.toLowerCase() !== request.account.toLowerCase()) return false;
  if (registration.kind === 'transaction' && request.kind === 'transaction') {
    return (
      registration.to?.toLowerCase() === request.to?.toLowerCase() &&
      registration.value === request.value &&
      registration.data.toLowerCase() === request.data.toLowerCase() &&
      registration.chainId === request.chainId &&
      (registration.gasLimit === undefined || registration.gasLimit === request.gasLimit) &&
      (registration.gasPrice === undefined || registration.gasPrice === request.gasPrice) &&
      (registration.maxFeePerGas === undefined ||
        registration.maxFeePerGas === request.maxFeePerGas) &&
      (registration.maxPriorityFeePerGas === undefined ||
        registration.maxPriorityFeePerGas === request.maxPriorityFeePerGas) &&
      (registration.nonce === undefined || registration.nonce === request.nonce)
    );
  }
  return (
    registration.kind === 'message' &&
    request.kind === 'message' &&
    registration.bytes.toLowerCase() === request.bytes.toLowerCase()
  );
}

export interface ApprovalToken {
  readonly address: string;
  readonly decimals: number;
  readonly symbol: string;
}

export interface ApprovalSwapPorts {
  readonly CONTRACTS: Readonly<Record<'PECOR' | 'Router' | 'PECORRouter', string>>;
  readonly TOKENS: Readonly<Record<string, ApprovalToken> & { USDL: ApprovalToken }>;
  readonly NATIVE_TOKEN: ApprovalToken;
  readonly getSwapNetwork: () => { readonly chainId: number };
}

export interface ApprovalInterfaces {
  readonly ERC20_ABI: ethers.InterfaceAbi;
  readonly PECOR_ABI: ethers.InterfaceAbi;
  readonly SIDIORA_ROUTER_ABI: ethers.InterfaceAbi;
  readonly PECOR_ROUTER_ABI: ethers.InterfaceAbi;
  readonly controllerAbi: ethers.InterfaceAbi;
  readonly resolverAbi: ethers.InterfaceAbi;
  readonly reverseRegistrarAbi: ethers.InterfaceAbi;
  readonly erc721Abi: ethers.InterfaceAbi;
}
