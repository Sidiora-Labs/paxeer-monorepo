import { getCrossverseSymbol, SID_TOKEN_ADDRESS } from '../api';
import { CHAIN_ID, TOKENS } from '../swap/sdk/addresses';
import { selectedWalletChainId, type WalletReadOptions } from '../wallet-read-contract';

export interface MarketReadOptions extends WalletReadOptions {
  poolAddress?: string | null;
}

export function marketIdentity(tokenId: string, options: MarketReadOptions = {}) {
  const address = tokenId.trim().toLowerCase();
  const chainId = options.chainId ?? selectedWalletChainId();
  const nativeSymbol =
    address === 'pax'
      ? 'PAX'
      : address === 'wpax' ||
          (chainId === CHAIN_ID && address === TOKENS.WPAX9.address.toLowerCase())
        ? 'WPAX'
        : null;
  const crossverse = chainId === CHAIN_ID ? getCrossverseSymbol(address) : null;
  const isSid = chainId === CHAIN_ID && address === SID_TOKEN_ADDRESS.toLowerCase();
  const market = nativeSymbol ? 'pax' : isSid ? 'sid' : crossverse;
  return {
    address,
    chainId,
    nativeSymbol,
    crossverse,
    isSid,
    market,
    symbol: crossverse?.toUpperCase() ?? nativeSymbol ?? (isSid ? 'SID' : undefined),
  };
}

/** Keep explorer decimal precision, and expand numeric market prices into decimal notation. */
export function positiveDecimal(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const [mantissa, exponent] = String(value).toLowerCase().split('e');
    if (exponent === undefined) return mantissa;
    const [whole, fraction = ''] = mantissa.split('.');
    const digits = whole + fraction;
    const point = whole.length + Number(exponent);
    if (point <= 0) return `0.${'0'.repeat(-point)}${digits}`;
    if (point >= digits.length) return digits + '0'.repeat(point - digits.length);
    return `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  if (typeof value !== 'string') return null;
  const decimal = value.trim();
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal) && /[1-9]/.test(decimal) ? decimal : null;
}
