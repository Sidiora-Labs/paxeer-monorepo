import { ethers } from 'ethers';
import { useWalletActions } from '@/providers/WalletProvider';
import { nameReviews, signNameBuild, type NameBuild } from '@/lib/pns-build';
import type { useReviewedRequest } from '@/wallet/approval/ApprovalHost';

export type NameRegister = ReturnType<typeof useReviewedRequest>;

export function useNameSigner() {
  return useWalletActions().getSigner;
}

/** Retain the numbered-head fallback on nodes that do not serve pending reads. */
export function nameBuildProvider(provider: ethers.Provider): ethers.Provider {
  return new Proxy(provider, {
    get(target, key) {
      if (key === 'getTransactionCount')
        return async (account: string, tag: string) => {
          try {
            return await target.getTransactionCount(account, tag);
          } catch (error) {
            if (tag !== 'pending') throw error;
            return target.getTransactionCount(account, 'latest');
          }
        };
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

export interface NameSigningObserver {
  before(request: ethers.TransactionRequest): Promise<void>;
  sent(response: ethers.TransactionResponse): Promise<void>;
  wait(response: ethers.TransactionResponse): Promise<ethers.TransactionReceipt | null>;
}

export async function signReviewedName(
  signer: ethers.Signer,
  build: NameBuild,
  register?: NameRegister,
  observer?: NameSigningObserver
): Promise<string> {
  const releases: (() => void)[] = [];
  try {
    if (register) for (const review of nameReviews(build)) releases.push(register(review));
    const boundary = new Proxy(signer, {
      get(target, key) {
        if (key === 'provider') return target.provider ? nameBuildProvider(target.provider) : null;
        if (key === 'sendTransaction' && observer)
          return async (request: ethers.TransactionRequest) => {
            await observer.before(request);
            const response = await target.sendTransaction(request);
            await observer.sent(response);
            return new Proxy(response, {
              get(tx, property) {
                if (property === 'wait') return () => observer.wait(tx);
                const value: unknown = Reflect.get(tx, property, tx);
                return typeof value === 'function' ? value.bind(tx) : value;
              },
            });
          };
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return await signNameBuild(boundary, build);
  } finally {
    releases.forEach((release) => release());
  }
}
