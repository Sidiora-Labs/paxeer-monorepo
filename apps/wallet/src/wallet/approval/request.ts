import { ethers } from 'ethers';
import type { ConfirmRequest, WalletTransaction } from '@paxeer/wallet';

export type ApprovalFacts =
  | {
      readonly kind: 'transaction';
      readonly account: string;
      readonly to: string | null;
      readonly value: bigint;
      readonly data: string;
      readonly chainId: number;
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
    const { from, to, value = '0x0', data = '0x', chainId } = tx as Record<string, unknown>;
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
    (tx.value !== undefined && tx.value < 0n)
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
      },
    ],
  });
}

export function sameApproval(left: ApprovalFacts, right: ApprovalFacts): boolean {
  if (left.account.toLowerCase() !== right.account.toLowerCase()) return false;
  if (left.kind === 'transaction' && right.kind === 'transaction') {
    return (
      left.to?.toLowerCase() === right.to?.toLowerCase() &&
      left.value === right.value &&
      left.data.toLowerCase() === right.data.toLowerCase() &&
      left.chainId === right.chainId
    );
  }
  return (
    left.kind === 'message' &&
    right.kind === 'message' &&
    left.bytes.toLowerCase() === right.bytes.toLowerCase()
  );
}
