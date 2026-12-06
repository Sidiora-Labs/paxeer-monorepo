import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type Lookup = (hostname: string) => Promise<readonly { address: string; family: number }[]>;
export class ResolutionError extends Error {
  constructor(public readonly reason: 'private_address' | 'unresolvable') {
    super(reason);
    this.name = 'ResolutionError';
  }
}

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) || address === '168.63.129.16');
  }
  if (isIP(address) !== 6) return false;
  // Only global unicast; mapped IPv4, translation, local and multicast ranges fail closed.
  const normalized = new URL(`https://[${address}]/`).hostname.slice(1, -1);
  const first = Number.parseInt(normalized.split(':')[0]!, 16);
  const second = Number.parseInt(normalized.split(':')[1] || '0', 16);
  return first >= 0x2000 && first <= 0x3fff &&
    !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) && first !== 0x2002 && first !== 0x3fff;
}

export class Resolver {
  constructor(private readonly lookup: Lookup = (hostname) => dnsLookup(hostname, { all: true, verbatim: true })) {}

  async resolve(hostname: string): Promise<readonly { address: string; family: number }[]> {
    const name = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (name === 'localhost' || name.endsWith('.localhost') || name === 'metadata.google.internal') {
      throw new ResolutionError('private_address');
    }
    let addresses: readonly { address: string; family: number }[];
    try { addresses = isIP(name) ? [{ address: name, family: isIP(name) }] : await this.lookup(name); }
    catch { throw new ResolutionError('unresolvable'); }
    if (!addresses.length) throw new ResolutionError('unresolvable');
    if (addresses.some(({ address, family }) => !isPublicAddress(address) || isIP(address) !== family)) {
      throw new ResolutionError('private_address');
    }
    return addresses;
  }
}
