import { CROSSVERSE_TOKEN_MAP } from '../api';
import { TOKENS } from '../constants';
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

const failedCandidates = new Map<string, Set<string>>();
const candidateAddresses = new Map<string, Map<string, string>>();
let observingImageErrors = false;

function observeIconCandidates(address: string, candidates: string[]): string[] {
  if (typeof window === 'undefined') return candidates;
  if (!observingImageErrors) {
    window.addEventListener(
      'error',
      (event) => {
        if (!(event.target instanceof HTMLImageElement)) return;
        const addresses = candidateAddresses.get(event.target.src);
        if (!addresses) return;
        for (const [key, source] of addresses) {
          const failed = failedCandidates.get(key) ?? new Set<string>();
          failed.add(source);
          failedCandidates.set(key, failed);
        }
      },
      true
    );
    observingImageErrors = true;
  }
  const available = candidates.filter((source) => !failedCandidates.get(address)?.has(source));
  for (const source of available) {
    const url = new URL(source, window.location.origin).href;
    const addresses = candidateAddresses.get(url) ?? new Map<string, string>();
    addresses.set(address, source);
    candidateAddresses.set(url, addresses);
  }
  return available;
}

export function tokenIconCandidates(token: TokenIconInput): string[] {
  const candidates: string[] = [];
  const address = token.address?.toLowerCase();
  const bundled = BUNDLED_TOKEN_ICONS[token.native ? 'native' : (address ?? '')];
  if (bundled) candidates.push(bundled);

  const explorer = mediaSource(token.icon_url);
  if (explorer !== undefined) candidates.push(explorer);

  if (address) candidates.push(`/wallet/api/token-icon/${address}`);
  return observeIconCandidates(token.native ? 'native' : (address ?? ''), candidates);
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
