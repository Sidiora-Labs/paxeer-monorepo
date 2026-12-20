import { feePolicy, type FeeProvider, type ResolvedFees } from '@sidioralabs/paxeer-wallet-core/payment';
import { preferencesRepository } from '../platform/storage/repositories';

export { estimateFeeWei, type ResolvedFees } from '@sidioralabs/paxeer-wallet-core/payment';

export function resolveFeeOverrides(provider: FeeProvider): Promise<ResolvedFees> {
  return feePolicy(provider, preferencesRepository.read());
}
