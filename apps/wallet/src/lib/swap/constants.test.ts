import { expect, it, vi } from 'vitest';

it('adds the eight wallet logos without changing the package defaults', async () => {
  vi.stubEnv('NEXT_PUBLIC_LOGO_DEV_TOKEN', 'example');
  try {
    const { SWAP_TOKENS } = await import('./constants');
    const { SWAP_TOKENS: defaults } = await import('@sidioralabs/paxeer-wallet-core/swap/constants');
    const expected = {
      USDC: 'usdc', USDT: 'usdt', WETH: 'weth', WBNB: 'wbnb',
      WUNI: 'uni', WSOL: 'sol', WDOGE: 'doge', WBCH: 'bch',
    };
    for (const [symbol, slug] of Object.entries(expected)) {
      const original = defaults.find((asset) => asset.symbol === symbol);
      expect(original).toBeDefined();
      expect(original?.iconUrl).toBeUndefined();
      expect(SWAP_TOKENS.find((asset) => asset.symbol === symbol)).toEqual({
        ...original,
        iconUrl: `https://img.logo.dev/crypto/${slug}?token=example&retina=true`,
      });
    }
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
