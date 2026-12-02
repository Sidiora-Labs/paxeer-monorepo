import { CROSSVERSE_TOKEN_MAP } from '../api';
import { TOKENS, walletApiUrl } from '../constants';
import { mediaSource } from '../security/media-policy';

const SYMBOL_ICONS: Readonly<Record<string, string>> = {
  PAX: '/wallet/tokens/PAX.png',
  SID: '/wallet/tokens/SID.png',
  USDC: '/wallet/tokens/USDC.png',
  USDT: '/wallet/tokens/USDT.png',
  ETH: '/wallet/tokens/ETH.png',
  SOL: '/wallet/tokens/SOL.png',
  BNB: '/wallet/tokens/BNB.png',
};

export const BUNDLED_TOKEN_ICONS: Readonly<Record<string, string>> = Object.freeze({
  native: SYMBOL_ICONS.PAX,
  ...Object.fromEntries(
    Object.values(TOKENS).flatMap((token) => {
      const symbol = ['WPAX', 'WPAX9'].includes(token.symbol) ? 'PAX' : token.symbol;
      const icon = SYMBOL_ICONS[symbol];
      return token.address && icon ? [[token.address.toLowerCase(), icon]] : [];
    })
  ),
  ...Object.fromEntries(
    Object.entries(CROSSVERSE_TOKEN_MAP).map(([address, symbol]) => [
      address.toLowerCase(),
      SYMBOL_ICONS[symbol.toUpperCase()],
    ])
  ),
});

export interface TokenIconInput {
  native?: boolean;
  address?: string | null;
  icon_url?: string | null;
}

const failedCandidates = new Set<string>();
const candidateAddresses = new Set<string>();
let observingImageErrors = false;

function observeIconCandidates(candidates: string[]): string[] {
  if (typeof window === 'undefined') return candidates;
  if (!observingImageErrors) {
    window.addEventListener(
      'error',
      (event) => {
        if (!(event.target instanceof HTMLImageElement)) return;
        const address = event.target.src;
        if (candidateAddresses.has(address)) failedCandidates.add(address);
      },
      true
    );
    observingImageErrors = true;
  }
  return candidates.filter((source) => {
    const address = new URL(source, window.location.origin).href;
    if (failedCandidates.has(address)) return false;
    candidateAddresses.add(address);
    return true;
  });
}

export function tokenIconCandidates(token: TokenIconInput): string[] {
  const candidates: string[] = [];
  const address = token.address?.toLowerCase();
  const bundled = BUNDLED_TOKEN_ICONS[token.native ? 'native' : (address ?? '')];
  if (bundled) candidates.push(bundled);

  const explorer = mediaSource(token.icon_url);
  if (explorer !== undefined) candidates.push(explorer);

  if (address) candidates.push(walletApiUrl('/wallet/api/token-icon', address));
  return observeIconCandidates([...new Set(candidates)]);
}

export function tokenMonogram(symbol: string | null | undefined): string {
  return (
    symbol
      ?.match(/[a-z0-9]/gi)
      ?.slice(0, 2)
      .join('')
      .toUpperCase() || 'TK'
  );
}
