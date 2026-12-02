import { defineConfig } from 'vitest/config';
import gatewayConfig from './vitest.config.js';

export default defineConfig({
  ...gatewayConfig,
  test: {
    ...gatewayConfig.test,
    include: ['test/e2e/*.proof.ts'],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 180_000,
    hookTimeout: 180_000
  }
});
