import { SWAP_TOKENS as defaults } from '@sidioralabs/paxeer-wallet-core/swap/constants';

export * from '@sidioralabs/paxeer-wallet-core/swap/constants';

const logos = new Map([
  ['USDC', 'usdc'],
  ['USDT', 'usdt'],
  ['WETH', 'weth'],
  ['WBNB', 'wbnb'],
  ['WUNI', 'uni'],
  ['WSOL', 'sol'],
  ['WDOGE', 'doge'],
  ['WBCH', 'bch'],
]);

// The wallet supplies its own public logo identifier at build time.
const token = process.env.NEXT_PUBLIC_LOGO_DEV_TOKEN;
export const SWAP_TOKENS = defaults.map((asset) => {
  const logo = logos.get(asset.symbol);
  if (!logo || !token) return asset;
  return { ...asset, iconUrl: `https://img.logo.dev/crypto/${logo}?token=${token}&retina=true` };
});
