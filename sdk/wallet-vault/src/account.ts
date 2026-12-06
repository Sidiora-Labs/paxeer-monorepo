import { secp256k1 } from '@noble/curves/secp256k1.js';
import { HDKey, HARDENED_OFFSET } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import {
  computeAddress,
  getBytes,
  hashMessage,
  hexlify,
  Signature,
  Transaction,
  TypedDataEncoder,
  type TransactionLike,
  type TypedDataDomain,
  type TypedDataField,
} from 'ethers';
import { entropyToPhrase } from './phrase.js';

export class AccountError extends Error {
  readonly code = 'invalid_account';

  constructor() {
    super('invalid_account');
  }
}

export type KeyOperation<T> = (key: Uint8Array) => T | Promise<T>;

function validateKey(key: Uint8Array): void {
  if (key.length !== 32 || !secp256k1.utils.isValidSecretKey(key)) {
    throw new AccountError();
  }
}

function wipeNode(node: HDKey): void {
  node.wipePrivateData();
  // HDKey exposes copies; clear the node's retained byte arrays as well.
  for (const value of Object.values(node)) {
    if (value instanceof Uint8Array) value.fill(0);
  }
}

export async function withDerivedKey<T>(
  entropy: Uint8Array,
  operation: KeyOperation<T>,
  index = 0
): Promise<T> {
  let seed: Uint8Array | undefined;
  let key: Uint8Array | null = null;
  const nodes: HDKey[] = [];
  try {
    if (!Number.isSafeInteger(index) || index < 0 || index >= HARDENED_OFFSET) {
      throw new AccountError();
    }
    seed = mnemonicToSeedSync(entropyToPhrase(entropy), '');
    let node = HDKey.fromMasterSeed(seed);
    nodes.push(node);
    for (const child of [
      44 + HARDENED_OFFSET,
      60 + HARDENED_OFFSET,
      HARDENED_OFFSET,
      0,
      index,
    ]) {
      node = node.deriveChild(child);
      nodes.push(node);
    }
    key = node.privateKey;
    if (!key) throw new AccountError();
    validateKey(key);
    return await operation(key);
  } catch {
    throw new AccountError();
  } finally {
    key?.fill(0);
    seed?.fill(0);
    for (const node of nodes) wipeNode(node);
  }
}

export async function withImportedKey<T>(
  key: Uint8Array,
  operation: KeyOperation<T>
): Promise<T> {
  try {
    validateKey(key);
    return await operation(key);
  } catch {
    throw new AccountError();
  } finally {
    key.fill(0);
  }
}

function publicAddress(key: Uint8Array): string {
  validateKey(key);
  return computeAddress(hexlify(secp256k1.getPublicKey(key, false)));
}

export function deriveAccount(entropy: Uint8Array, index = 0): Promise<string> {
  return withDerivedKey(entropy, publicAddress, index);
}

export function importAccount(key: Uint8Array): Promise<string> {
  return withImportedKey(key, publicAddress);
}

function signDigest(key: Uint8Array, digest: string): Signature {
  validateKey(key);
  const signature = secp256k1.sign(getBytes(digest), key, {
    prehash: false,
    lowS: true,
    format: 'recovered',
  });
  return Signature.from({
    r: hexlify(signature.subarray(1, 33)),
    s: hexlify(signature.subarray(33, 65)),
    v: signature[0]! + 27,
  });
}

export function signMessage(key: Uint8Array, message: string | Uint8Array): string {
  try {
    return signDigest(key, hashMessage(message)).serialized;
  } catch {
    throw new AccountError();
  } finally {
    key.fill(0);
  }
}

export function signTypedData(
  key: Uint8Array,
  domain: TypedDataDomain,
  types: Record<string, TypedDataField[]>,
  value: Record<string, unknown>
): string {
  try {
    return signDigest(key, TypedDataEncoder.hash(domain, types, value)).serialized;
  } catch {
    throw new AccountError();
  } finally {
    key.fill(0);
  }
}

export function signTransaction(key: Uint8Array, request: TransactionLike): string {
  try {
    const transaction = Transaction.from(request);
    if (transaction.signature !== null) throw new AccountError();
    transaction.signature = signDigest(key, transaction.unsignedHash);
    return transaction.serialized;
  } catch {
    throw new AccountError();
  } finally {
    key.fill(0);
  }
}
