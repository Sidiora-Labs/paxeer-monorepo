'use client';

/**
 * The one door of every name transaction (commitment, registration, renewal, primary name, website record and
 * transfer). Each of them takes its signer from `useNameSigner`.
 *
 * Task 22.44.223 (the approval host) has landed: the wallet now asks for approval of every transaction it signs,
 * unless the view registered the exact transaction it reviewed (`useReviewedRequest`, `@/wallet/approval`). The name
 * transactions are built inside `@/lib/pns` and `./pnsRegistration` only once the signer is in hand (the commitment
 * draws its secret there, renewal reads its price there, the reverse registrar and token interfaces are private to
 * that file), so this view cannot hand the host a reviewed transaction before the send. Until those builders are
 * exported, the adapter keeps today's path: the signer of the wallet, whose every name transaction meets the host's
 * own approval prompt after the cost review of this view.
 */
import { useWalletActions } from '@/providers/WalletProvider';

export function useNameSigner() {
  return useWalletActions().getSigner;
}
