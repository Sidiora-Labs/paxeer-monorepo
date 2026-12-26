import {
  calculateExistenceRoot,
  ics23,
  iavlSpec,
  tendermintSpec,
  verifyMembership,
  verifyNonMembership,
} from '@confio/ics23';
import { hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export type ProofOp = {
  type: string;
  key: Uint8Array | string;
  data: Uint8Array | string;
};

export type StorageProofInput = {
  proofOps: readonly ProofOp[] | { ops: readonly ProofOp[] };
  appHash: Uint8Array;
  store: string;
  key: Uint8Array;
  value: Uint8Array;
};

export type StorageAbsenceInput = Omit<StorageProofInput, 'value'>;

export class ProofError extends Error {
  retriesExhausted = false;

  constructor(
    public readonly op: string,
    message: string,
    cause?: unknown
  ) {
    super(`${op}: ${message}`, { cause });
    this.name = 'ProofError';
  }
}

function opBytes(value: Uint8Array | string): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value.startsWith('0x')) return hexToBytes(value.slice(2));
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function checkEncoding(proof: ics23.IExistenceProof, iavl: boolean) {
  const prefix = proof.leaf?.prefix;
  if (!prefix || prefix[0] !== 0) throw new Error('Invalid leaf prefix');
  if (iavl) {
    // IAVL writes signed varints for height 0, size 1 and the version.
    const version = prefix.subarray(2);
    const last = version.at(-1);
    if (
      prefix[1] !== 2 ||
      last === undefined ||
      version.length > 10 ||
      (version.length === 10 && last > 1) ||
      (version[0]! & 1) !== 0 ||
      (version.length > 1 && last === 0) ||
      version.findIndex((byte) => byte < 128) !== version.length - 1
    )
      throw new Error('Invalid IAVL leaf prefix');
  } else if (prefix.length !== 1) {
    throw new Error('Invalid multistore leaf prefix');
  }
  for (const inner of proof.path ?? []) {
    const length = inner.suffix?.length ?? 0;
    if (length !== 0 && length !== (iavl ? 33 : 32))
      throw new Error('Invalid inner suffix');
  }
}

// Candidate only. All paths must verify and a consensus header must commit this root.
export function proofRoot(ops: readonly ProofOp[]): Uint8Array {
  try {
    const op = ops[1];
    if (op?.type !== 'ics23:simple') throw new Error('Missing multistore proof');
    const proof = ics23.CommitmentProof.decode(opBytes(op.data));
    if (!proof.exist) throw new Error('Expected an existence proof');
    checkEncoding(proof.exist, false);
    return calculateExistenceRoot(proof.exist);
  } catch (error) {
    throw new ProofError('ics23:simple', 'Invalid multistore proof', error);
  }
}

export function verifyStorageProof({
  proofOps,
  appHash,
  store,
  key,
  value,
}: StorageProofInput): true {
  const ops = 'ops' in proofOps ? proofOps.ops : proofOps;
  const stages = [
    { type: 'ics23:iavl', spec: iavlSpec },
    { type: 'ics23:simple', spec: tendermintSpec },
  ];
  if (ops.length !== 2) {
    const failing = ops.length < 2 ? stages[ops.length]!.type : ops[2]!.type;
    throw new ProofError(failing, 'Expected exactly the IAVL and multistore proof ops');
  }
  let expectedKey = key;
  let expectedValue = value;
  for (const [index, stage] of stages.entries()) {
    const op = ops[index]!;
    try {
      if (op.type !== stage.type) throw new Error(`Unexpected op ${op.type}`);
      const opKey = opBytes(op.key);
      if (
        opKey.length !== expectedKey.length ||
        !opKey.every((byte, i) => byte === expectedKey[i])
      ) {
        throw new Error('Op key does not match the requested key');
      }
      const proof = ics23.CommitmentProof.decode(opBytes(op.data));
      if (!proof.exist || proof.nonexist || proof.batch || proof.compressed) {
        throw new Error('Expected an existence proof');
      }
      checkEncoding(proof.exist, index === 0);
      const root = index === 0 ? calculateExistenceRoot(proof.exist) : appHash;
      if (
        root.length !== 32 ||
        !verifyMembership(proof, stage.spec, root, expectedKey, expectedValue)
      ) {
        throw new Error('Membership verification failed');
      }
      expectedKey = utf8ToBytes(store);
      expectedValue = root;
    } catch (error) {
      throw new ProofError(
        stage.type,
        error instanceof Error ? error.message : String(error),
        error
      );
    }
  }
  return true;
}

export function verifyStorageAbsence({
  proofOps,
  appHash,
  store,
  key,
}: StorageAbsenceInput): true {
  const ops = 'ops' in proofOps ? proofOps.ops : proofOps;
  const stages = ['ics23:iavl', 'ics23:simple'];
  if (ops.length !== 2) {
    const failing = ops.length < 2 ? stages[ops.length]! : ops[2]!.type;
    throw new ProofError(failing, 'Expected exactly the IAVL and multistore proof ops');
  }
  let expectedKey = key;
  let storeRoot: Uint8Array = new Uint8Array();
  for (const [index, stage] of stages.entries()) {
    const op = ops[index]!;
    try {
      if (op.type !== stage) throw new Error(`Unexpected op ${op.type}`);
      const opKey = opBytes(op.key);
      if (
        opKey.length !== expectedKey.length ||
        !opKey.every((byte, i) => byte === expectedKey[i])
      ) {
        throw new Error('Op key does not match the requested key');
      }
      const proof = ics23.CommitmentProof.decode(opBytes(op.data));
      if (index === 0) {
        if (!proof.nonexist || proof.exist || proof.batch || proof.compressed) {
          throw new Error('Expected a non-existence proof');
        }
        const absentKey = proof.nonexist.key;
        if (
          !absentKey ||
          absentKey.length !== key.length ||
          !absentKey.every((byte, i) => byte === key[i])
        ) {
          throw new Error('Non-existence proof key does not match the requested key');
        }
        const neighbour = proof.nonexist.left ?? proof.nonexist.right;
        if (!neighbour) throw new Error('Non-existence proof has no neighbour');
        if (proof.nonexist.left) checkEncoding(proof.nonexist.left, true);
        if (proof.nonexist.right) checkEncoding(proof.nonexist.right, true);
        storeRoot = calculateExistenceRoot(neighbour);
        if (
          storeRoot.length !== 32 ||
          !verifyNonMembership(proof, iavlSpec, storeRoot, key)
        ) {
          throw new Error('Non-membership verification failed');
        }
      } else {
        if (!proof.exist || proof.nonexist || proof.batch || proof.compressed) {
          throw new Error('Expected an existence proof');
        }
        checkEncoding(proof.exist, false);
        if (
          appHash.length !== 32 ||
          !verifyMembership(proof, tendermintSpec, appHash, expectedKey, storeRoot)
        ) {
          throw new Error('Membership verification failed');
        }
      }
      expectedKey = utf8ToBytes(store);
    } catch (error) {
      throw new ProofError(
        stage,
        error instanceof Error ? error.message : String(error),
        error
      );
    }
  }
  return true;
}
