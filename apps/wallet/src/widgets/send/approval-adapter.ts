'use client';

/**
 * The one place the send flow talks to the wallet's approval interface. The review page registers exactly the
 * request it showed (the snapshot taken when it opened), for the time its submit runs, and releases it when the
 * submit settles or the page goes away. The calls and their order are those of `SendConfirmation`.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import { transferTransaction } from '@/wallet/session';

export interface ReviewedSendRequest {
  /** Sender account address of the snapshot. */
  account: string;
  /** Chain of the snapshot. */
  chainId: number;
  to: string;
  /** Amount in token units, as typed. */
  value: string;
  /** Contract address; undefined for native PAX. */
  tokenAddress?: string;
  decimals?: number;
}

export type ReleaseReviewedRequest = () => void;

/**
 * Returns `register(request)`, which registers the reviewed transfer and returns its release. A request that
 * cannot be built into a transaction registers nothing (the wallet then raises its own prompt).
 */
export function useReviewedSendRequest(): (request: ReviewedSendRequest) => ReleaseReviewedRequest {
  const register = useReviewedRequest();
  const releaseRef = useRef<ReleaseReviewedRequest | null>(null);
  useEffect(() => () => releaseRef.current?.(), []);
  return useCallback(
    (request: ReviewedSendRequest) => {
      let transaction: ReturnType<typeof transferTransaction> | undefined;
      try {
        transaction = transferTransaction(
          {
            to: request.to,
            value: request.value,
            tokenAddress: request.tokenAddress,
            decimals: request.decimals,
          },
          request.chainId
        );
      } catch {
        transaction = undefined;
      }
      releaseRef.current?.();
      let release: ReleaseReviewedRequest | undefined;
      if (transaction) {
        release = register({ kind: 'transaction', account: request.account, transaction });
        releaseRef.current = release;
      }
      return () => {
        release?.();
        if (releaseRef.current === release) releaseRef.current = null;
      };
    },
    [register]
  );
}
