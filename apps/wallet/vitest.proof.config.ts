import { defineConfig } from 'vitest/config';
import walletConfig from './vitest.config';

export default defineConfig({
  ...walletConfig,
  test: {
    ...walletConfig.test,
    include: ['src/lib/wallet/v2/local-send.proof.ts'],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
