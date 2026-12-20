import { configureSwapPorts } from '@sidioralabs/paxeer-wallet-core/swap/ports';
import { swapRecordsStorage } from '@/platform/storage/swap-records';

configureSwapPorts({
  storage: () => {
    return typeof window === 'undefined' ? null : swapRecordsStorage;
  },
});

export * from '@sidioralabs/paxeer-wallet-core/swap/storage';
