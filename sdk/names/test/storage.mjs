import { calculateExistenceRoot, ics23, iavlSpec, tendermintSpec } from '@confio/ics23';

const resolver = '0x0000000000000000000000000000000000001028';
const word = (value) => Buffer.from(BigInt(value).toString(16).padStart(64, '0'), 'hex');
const storageKey = (slot) => Buffer.from('03' + resolver.slice(2) + slot.slice(2), 'hex');

export function liveWords(sdk, name, digest, owner = 1n) {
  const labels = name.split('.');
  const node = sdk.namehash(name);
  const words = new Map([
    [sdk.gracePeriodSlot(), 30n],
    [sdk.tokenExpirySlot(sdk.labelhash(labels.at(-2))), 100n],
    [sdk.nodeOwnerSlot(node), owner],
    [sdk.contenthashSlot(node), digest],
  ]);
  if (labels.length === 2) words.set(sdk.nodeResolverSlot(node), resolver);
  for (let i = 0; i < labels.length - 1; i++) {
    const level = sdk.namehash(labels.slice(i).join('.'));
    words.set(sdk.nodeVersionSlot(level), BigInt(i + 1));
    words.set(sdk.nodeParentSlot(level), sdk.namehash(labels.slice(i + 1).join('.')));
    if (i < labels.length - 2) words.set(sdk.nodeParentVersionSlot(level), BigInt(i + 2));
  }
  return words;
}

function branch(leaves) {
  if (leaves.length === 1) return { height: 0, root: calculateExistenceRoot(leaves[0]) };
  const mid = Math.floor(leaves.length / 2);
  const left = leaves.slice(0, mid);
  const right = leaves.slice(mid);
  const a = branch(left);
  const b = branch(right);
  const height = 1 + Math.max(a.height, b.height);
  const prefix = Buffer.of(2 * height, 2 * leaves.length, 2, 32);
  const hash = ics23.HashOp.SHA256;
  for (const leaf of left) {
    leaf.path.push({ hash, prefix, suffix: Buffer.concat([Buffer.of(32), b.root]) });
  }
  for (const leaf of right) {
    leaf.path.push({ hash, prefix: Buffer.concat([prefix, a.root, Buffer.of(32)]) });
  }
  return { height, root: calculateExistenceRoot(leaves[0]) };
}

function op(type, key, proof) {
  return {
    type,
    key: key.toString('base64'),
    data: Buffer.from(ics23.CommitmentProof.encode(proof).finish()).toString('base64'),
  };
}

export function proofTree(words) {
  const entries = [[Buffer.of(1), Buffer.of(1)]];
  for (const [slot, value] of words) entries.push([storageKey(slot), word(value)]);
  const leaves = entries
    .sort(([a], [b]) => a.compare(b))
    .map(([key, value]) => ({
      key,
      value,
      path: [],
      leaf: { ...iavlSpec.leafSpec, prefix: Buffer.of(0, 2, 2) },
    }));
  const store = {
    key: Buffer.from('evm'),
    value: branch(leaves).root,
    leaf: tendermintSpec.leafSpec,
    path: [],
  };
  const simple = op('ics23:simple', store.key, { exist: store });
  const appHash = Buffer.from(calculateExistenceRoot(store));
  function proof(slots) {
    const storageProof = [];
    const hexValues = [];
    for (const slot of slots) {
      const key = storageKey(slot);
      const exist = leaves.find((leaf) => leaf.key.equals(key));
      const nonexist = {
        key,
        left: leaves.findLast((leaf) => leaf.key.compare(key) < 0),
        right: leaves.find((leaf) => leaf.key.compare(key) > 0),
      };
      hexValues.push(exist?.value.toString('hex') ?? '');
      storageProof.push({
        ops: [op('ics23:iavl', key, exist ? { exist } : { nonexist }), simple],
      });
    }
    return { address: resolver, storageProof, hexValues };
  }
  return { appHash, proof };
}
