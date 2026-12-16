import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

export const IDLE_MS = 10 * 60 * 1000;
export const MAX_SESSION_MS = 60 * 60 * 1000;
export class SessionLimitError extends Error {
  readonly statusCode = 429;
  readonly code = 'session_limit';
  constructor() { super('Browser session limit reached.'); }
}

export class SessionCaps {
  private readonly owners = new Map<string, { created: number; active: number }>();
  constructor(readonly maximum = 20, private readonly now = Date.now) {}
  reserve(owner: string) {
    owner = owner.toLowerCase();
    if (this.owners.has(owner) || this.owners.size >= this.maximum) throw new SessionLimitError();
    const time = this.now();
    this.owners.set(owner, { created: time, active: time });
    return time;
  }
  touch(owner: string) { const entry = this.owners.get(owner.toLowerCase()); if (entry) entry.active = this.now(); }
  release(owner: string) { this.owners.delete(owner.toLowerCase()); }
  reason(owner: string): 'idle_timeout' | 'session_expired' | undefined {
    const entry = this.owners.get(owner.toLowerCase());
    if (!entry) return undefined;
    if (this.now() - entry.created >= MAX_SESSION_MS) return 'session_expired';
    if (this.now() - entry.active >= IDLE_MS) return 'idle_timeout';
    return undefined;
  }
}

export type AddressRefusal = 'not_https' | 'private_address' | 'unresolvable';
export class AddressRefusedError extends Error {
  readonly statusCode = 422;
  readonly code = 'address_refused';
  constructor(readonly reason: AddressRefusal) { super('This page address is not allowed.'); }
}
const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['::', 96], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
  ['2001:db8::', 32], ['2001::', 32], ['2002::', 16], ['64:ff9b::', 96]] as const) blocked.addSubnet(address, prefix, 'ipv6');

export type AddressLookup = (hostname: string) => Promise<{ address: string; family: number }[]>;
export async function validateStartAddress(value: string, resolve: AddressLookup = hostname => lookup(hostname, { all: true })) {
  let url: URL;
  try { url = new URL(value); } catch { throw new AddressRefusedError('not_https'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new AddressRefusedError('not_https');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(hostname)) throw new AddressRefusedError('private_address');
  let addresses: { address: string; family: number }[];
  try { addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await resolve(hostname); }
  catch { throw new AddressRefusedError('unresolvable'); }
  if (!addresses.length) throw new AddressRefusedError('unresolvable');
  if (addresses.some(({ address }) => !isIP(address) || blocked.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6'))) {
    throw new AddressRefusedError('private_address');
  }
  return url.href;
}
