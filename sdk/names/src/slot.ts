import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

// PaxPublicResolver.manifestDigest mapping slot in resolver_layout_v1.json.
export const MANIFEST_DIGEST_SLOT = 0;
export const NAMES_RESOLVER = '0x0000000000000000000000000000000000001028' as const;

const layoutPrefix = utf8ToBytes('pax.names.v1/');

function key(value: string): Uint8Array {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value))
    throw new TypeError('Storage key must be a 32-byte 0x-hex value');
  return hexToBytes(value.slice(2));
}

export type NamesSlotTag =
  | 'node.owner'
  | 'node.resolver'
  | 'node.version'
  | 'node.parent'
  | 'node.parentVersion'
  | 'node.depth'
  | 'token.expiry'
  | 'rec.addr'
  | 'rec.name'
  | 'rec.text'
  | 'param.grace';

export function namesSlot(tag: NamesSlotTag, ...keys: readonly string[]): `0x${string}` {
  const count =
    tag === 'param.grace' ? 0 : tag === 'rec.text' ? 3 : tag.startsWith('rec.') ? 2 : 1;
  if (keys.length !== count) throw new TypeError(`${tag} requires ${count} keys`);
  const bytes = concatBytes(
    layoutPrefix,
    utf8ToBytes(tag),
    Uint8Array.of(0),
    ...keys.map(key)
  );
  return `0x${bytesToHex(keccak_256(bytes))}`;
}

export const nodeOwnerSlot = (node: string) => namesSlot('node.owner', node);
export const nodeResolverSlot = (node: string) => namesSlot('node.resolver', node);
export const nodeVersionSlot = (node: string) => namesSlot('node.version', node);
export const nodeParentSlot = (node: string) => namesSlot('node.parent', node);
export const nodeParentVersionSlot = (node: string) =>
  namesSlot('node.parentVersion', node);
export const nodeDepthSlot = (node: string) => namesSlot('node.depth', node);
export const tokenExpirySlot = (label: string) => namesSlot('token.expiry', label);
export const gracePeriodSlot = () => namesSlot('param.grace');

function versionKey(version: bigint) {
  if (version < 0n || version >= 1n << 256n) throw new RangeError('Invalid version');
  return `0x${version.toString(16).padStart(64, '0')}`;
}

export const recordAddrSlot = (node: string, version: bigint) =>
  namesSlot('rec.addr', node, versionKey(version));
export const recordNameSlot = (node: string, version: bigint) =>
  namesSlot('rec.name', node, versionKey(version));
export const recordTextSlot = (node: string, version: bigint, textKey: string) =>
  namesSlot(
    'rec.text',
    node,
    versionKey(version),
    `0x${bytesToHex(keccak_256(utf8ToBytes(textKey)))}`
  );

export function contenthashSlot(node: string): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{64}$/.test(node)) {
    throw new TypeError('Name node must be a 32-byte 0x-hex string');
  }
  const slot = hexToBytes(MANIFEST_DIGEST_SLOT.toString(16).padStart(64, '0'));
  return `0x${bytesToHex(keccak_256(concatBytes(hexToBytes(node.slice(2)), slot)))}`;
}
