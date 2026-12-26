import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { labelhash, namehash, normalize } from './namehash.js';
import {
  ProofError,
  proofRoot,
  verifyStorageAbsence,
  verifyStorageProof,
  type ProofOp,
} from './proof.js';
import { checkChainId, headerSeconds, signedHeaderAt } from './header.js';
import {
  NAMES_RESOLVER,
  contenthashSlot,
  tokenExpirySlot,
  gracePeriodSlot,
  nodeOwnerSlot,
  nodeResolverSlot,
  nodeVersionSlot,
  nodeParentSlot,
  nodeParentVersionSlot,
} from './slot.js';

export type HeaderSource = {
  readonly chainId?: string;
  readonly rpc?: { readonly origin: string; readonly kind: 'evm' | 'consensus' };
  appHashAt(height: bigint, signal?: AbortSignal): Promise<Uint8Array>;
  timeAt?(height: bigint, signal?: AbortSignal): Promise<bigint>;
  latestCommit?(signal?: AbortSignal): Promise<{ height: bigint; appHash: Uint8Array }>;
};

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Expected an RPC object');
  }
  return value as Record<string, unknown>;
}

function heightOf(value: unknown): bigint {
  if (
    !(
      (typeof value === 'number' && Number.isSafeInteger(value)) ||
      (typeof value === 'string' && /^(?:[1-9][0-9]*|0x[0-9a-fA-F]+)$/.test(value))
    )
  ) {
    throw new TypeError('Proof response must include an exact proven height');
  }
  const height = BigInt(value);
  if (height <= 0n) throw new TypeError('Proven height must be positive');
  return height;
}

class HistoricalProofLimit extends Error {}

export class ProofRateLimitError extends Error {
  readonly code = 'proof_rate_limited';

  constructor() {
    super('This node is limiting proof requests. Try again or use another RPC.');
    this.name = 'ProofRateLimitError';
  }
}

function delay(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function rpcResult(
  response: Response,
  method: 'eth_blockNumber' | 'eth_getProof'
): Promise<unknown> {
  if (!response.ok) throw new Error(`RPC HTTP status ${response.status}`);
  const envelope = record(await response.json());
  if (envelope.error != null) {
    const error = record(envelope.error);
    // A commit can move the live tree while the node is querying a proof.
    if (
      method === 'eth_getProof' &&
      error.code === -32000 &&
      typeof error.message === 'string' &&
      /^storage proof query failed \(code 26\)(?::|$)/.test(error.message)
    )
      throw new ProofError(method, error.message, error);
    if (
      typeof error.message === 'string' &&
      /\bhistorical proof (?:rate limited|busy)\b/.test(error.message)
    )
      throw new HistoricalProofLimit('Historical proof rate limited');
    throw new Error(`RPC error: ${JSON.stringify(envelope.error)}`);
  }
  return envelope.result;
}

async function rpcResponse(response: Response): Promise<Record<string, unknown>> {
  return record(await rpcResult(response, 'eth_getProof'));
}

function proofOps(value: unknown): ProofOp[] {
  const ops = record(value).ops;
  if (!Array.isArray(ops)) throw new ProofError('proofOps', 'Missing proof ops');
  return ops.map((value) => {
    const op = record(value);
    if (
      typeof op.type !== 'string' ||
      typeof op.key !== 'string' ||
      typeof op.data !== 'string'
    ) {
      throw new ProofError('proofOps', 'Invalid encoded proof op');
    }
    return { type: op.type, key: op.key, data: op.data };
  });
}

export type ResolutionOptions = {
  chainId: string;
  rpcUrl: string;
  resolver?: string;
  headers: HeaderSource;
  /** Only for an RPC you operate and trust for both roles. */
  allowSameOrigin?: boolean;
  signal?: AbortSignal;
};

export type ResolutionFailureReason =
  | 'names_not_active'
  | 'never_made'
  | 'ended'
  | 'parent_changed_hands'
  | 'resolver_elsewhere'
  | 'no_digest';

export type ContentResolution = {
  digest: `0x${string}`;
  height: bigint;
  provenTime: bigint;
  endTime: bigint;
  verified: true;
};

export type DetailedResolution = {
  height: bigint;
  provenTime: bigint;
  expiry: bigint;
  endTime: bigint;
  owner: `0x${string}`;
  resolver: `0x${string}`;
} & (
  | { status: 'resolved'; resolution: ContentResolution }
  | { status: 'unresolved'; reason: ResolutionFailureReason }
);

async function blockNumberAt(rpcUrl: string, signal: AbortSignal) {
  const blockNumber = await rpcResult(
    await fetch(rpcUrl, {
      signal,
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_blockNumber',
        params: [],
      }),
    }),
    'eth_blockNumber'
  );
  if (
    typeof blockNumber !== 'string' ||
    !/^0x[1-9a-fA-F][0-9a-fA-F]*$/.test(blockNumber)
  ) {
    throw new TypeError('eth_blockNumber must return a positive hex quantity');
  }
  return BigInt(blockNumber);
}

async function readBatch(
  rpcUrl: string,
  slots: string[],
  signal: AbortSignal,
  anchor?: { height: bigint; appHash: Uint8Array }
) {
  const tag = anchor ? `0x${anchor.height.toString(16)}` : 'latest';
  const result = await rpcResponse(
    await fetch(rpcUrl, {
      signal,
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'eth_getProof',
        params: [NAMES_RESOLVER, slots, tag],
      }),
    })
  );
  if (
    typeof result.address !== 'string' ||
    result.address.toLowerCase() !== NAMES_RESOLVER
  ) {
    throw new ProofError(
      'ics23:iavl',
      'Proof response address differs from the resolver'
    );
  }
  const reported = 'height' in result ? heightOf(result.height) : undefined;
  if (anchor && reported !== undefined && reported !== anchor.height)
    throw new ProofError('proofOps', 'Wrong proof height');
  const { hexValues, storageProof } = result;
  if (
    !Array.isArray(hexValues) ||
    hexValues.length !== slots.length ||
    !Array.isArray(storageProof) ||
    storageProof.length !== slots.length
  ) {
    throw new ProofError('ics23:iavl', 'Expected one word and proof per slot');
  }
  const appHash = anchor?.appHash ?? proofRoot(proofOps(storageProof[0]));
  const words = new Map<string, bigint>();
  const prefix = concatBytes(Uint8Array.of(3), hexToBytes(NAMES_RESOLVER.slice(2)));
  for (const [index, slot] of slots.entries()) {
    const key = concatBytes(prefix, hexToBytes(slot.slice(2)));
    const input = { proofOps: proofOps(storageProof[index]), appHash, store: 'evm', key };
    const word: unknown = hexValues[index];
    if (word === '') {
      verifyStorageAbsence(input);
      words.set(slot, 0n);
    } else {
      if (typeof word !== 'string' || !/^(?:0x)?[0-9a-fA-F]{64}$/.test(word))
        throw new ProofError('ics23:iavl', 'Expected a 32-byte storage word');
      const value = hexToBytes(word.replace(/^0x/, ''));
      verifyStorageProof({ ...input, value });
      words.set(slot, BigInt(`0x${bytesToHex(value)}`));
    }
  }
  return { words, appHash, reported };
}

async function committedHeight(
  headers: HeaderSource,
  first: bigint,
  root: Uint8Array,
  signal: AbortSignal,
  initialHash?: Uint8Array
) {
  const missing = new ProofError('header', 'No matching committed app hash');
  const deadline = new AbortController();
  const request = AbortSignal.any([signal, deadline.signal]);
  const evm = headers.rpc?.kind === 'evm';
  // EVM followers can take the remainder of the shared read deadline to catch up.
  const timer = evm ? undefined : setTimeout(() => deadline.abort(missing), 15_000);
  try {
    // Header h + 1 commits the application state produced by block h.
    function matches(hash: Uint8Array) {
      request.throwIfAborted();
      return hash.length === root.length && hash.every((byte, i) => byte === root[i]);
    }
    if (!headers.latestCommit) {
      for (let h = first + 1n; h <= first + 12n; h++) {
        if (matches(await headers.appHashAt(h, request))) return h - 1n;
      }
      throw missing;
    }

    // Freeze both bounds. Time spent getting the proof can only raise the ceiling.
    request.throwIfAborted();
    let tip = await headers.latestCommit(request);
    // A proof 12 blocks ahead of an EVM follower needs one more block to commit it.
    const last = (tip.height > first ? tip.height : first) + (evm ? 13n : 12n);
    let low = first > 13n ? first - 12n : 2n;
    if (evm) {
      // Check new commits in ascending groups. Poll before looking backwards,
      // even if the tip advanced while the proof was in flight.
      if (initialHash && first >= low && matches(initialHash)) return first - 1n;
      let next = first + 1n;
      let previous = first - 1n;
      let polls = 0;
      const scan = async (start: bigint, end: bigint, step: bigint) => {
        let h = start;
        while ((end - h) * step >= 0n) {
          const heights: bigint[] = [];
          while (heights.length < 4 && (end - h) * step >= 0n) {
            heights.push(h);
            h += step;
          }
          const hashes = await Promise.all(heights.map((n) => headers.appHashAt(n, request)));
          const index = hashes.findIndex(matches);
          if (index >= 0) return heights[index]! - 1n;
        }
      };
      for (;;) {
        const high = tip.height < last ? tip.height : last;
        if (high >= next) {
          if (high === tip.height && matches(tip.appHash)) return high - 1n;
          const found = await scan(next, high === tip.height ? high - 1n : high, 1n);
          if (found !== undefined) return found;
          next = high + 1n;
        }
        if (previous >= low && (polls >= 2 || next > last)) {
          const found = await scan(previous, low, -1n);
          if (found !== undefined) return found;
          previous = low - 1n;
        }
        if (next > last) throw missing;
        await delay(150, request);
        tip = await headers.latestCommit(request);
        polls++;
      }
    }
    for (;;) {
      const high = tip.height < last ? tip.height : last;
      for (let h = high; h >= low; h--) {
        const hash = h === tip.height ? tip.appHash : await headers.appHashAt(h, request);
        if (matches(hash)) return h - 1n;
      }
      if (high >= low) low = high + 1n;
      if (low > last) throw missing;
      await delay(250, request);
      request.throwIfAborted();
      tip = await headers.latestCommit(request);
    }
  } finally {
    clearTimeout(timer);
  }
}

function checkProofRetry(error: unknown, failures: number) {
  if (!(error instanceof ProofError)) throw error;
  if (failures >= 5) {
    error.retriesExhausted = true;
    throw error;
  }
}

async function readWords(
  rpcUrl: string,
  slots: string[],
  headers: HeaderSource,
  signal: AbortSignal
) {
  const deadline = new AbortController();
  const request = AbortSignal.any([signal, deadline.signal]);
  let refusals = 0;
  const timer = setTimeout(() => {
    deadline.abort(refusals ? new ProofRateLimitError() : new Error('Proof timed out'));
  }, 60_000);
  request.addEventListener('abort', () => clearTimeout(timer), { once: true });
  try {
    const initial = await headers.latestCommit?.(request);
    const first = initial?.height ?? (await blockNumberAt(rpcUrl, request));
    let waiting = 0;
    async function latest(id: number) {
      let batch;
      waiting++;
      try {
        batch = await readBatch(rpcUrl, slots, request);
      } catch (error) {
        return { id, error };
      } finally {
        waiting--;
      }

      // Header failures are final, even when the header source throws ProofError.
      const height = await committedHeight(headers, first, batch.appHash, request, initial?.appHash);
      if (batch.reported !== undefined && batch.reported !== height)
        return { id, error: new ProofError('proofOps', 'Wrong proof height') };
      const provenTime = await headers.timeAt!(height, request);
      return { id, result: { height, words: batch.words, provenTime } };
    }

    // A slow latest query can become historical as a block arrives. Give
    // another whole proof a chance, reserving a try for each open request.
    const active = new Map<number, ReturnType<typeof latest>>();
    let failures = 0;
    let invalid: ProofError | undefined;
    let id = 0;
    let nextStart = 0;
    let waitForOther = false;
    while (active.size || refusals < 3) {
      request.throwIfAborted();
      const canStart =
        !waitForOther && refusals < 3 && active.size < 2 && failures + active.size < 5 &&
        (active.size === 0 || waiting > 0);
      const wait = Math.ceil(nextStart - performance.now());
      if (canStart && wait <= 0) {
        id++;
        active.set(id, latest(id));
        nextStart = performance.now() + 1000;
        continue;
      }
      const finished = canStart
        ? await Promise.race([...active.values(), delay(wait, request)])
        : await Promise.race(active.values());
      if (!finished) continue;
      active.delete(finished.id);
      waitForOther = false;
      if (finished.result) return finished.result;
      if (finished.error instanceof HistoricalProofLimit) {
        refusals++;
      } else if (finished.error instanceof ProofError) {
        invalid = finished.error;
        checkProofRetry(invalid, ++failures);
        nextStart = Math.max(nextStart, performance.now() + 150);
      } else {
        // Do not replace a transport failure. Process the remaining request
        // normally, including its own proof retries or rate-limit backoff.
        if (!active.size) throw finished.error;
        waitForOther = true;
      }
    }
    // Only repeated limits justify switching to single slots.
    if (invalid) throw invalid;

    // The default historical limiter grants one permit per second, even in a batch.
    const tip = await headers.latestCommit?.(request);
    if (tip && tip.height < first - 12n)
      throw new ProofError('header', 'Historical anchor below the original header window');
    const height = tip ? tip.height - 1n : first;
    if (height <= 0n) throw new RangeError('No committed state yet');
    const appHash = tip?.appHash ?? (await headers.appHashAt(height + 1n, request));
    const anchor = { height, appHash };
    const words = new Map<string, bigint>();
    const provenTime = await headers.timeAt!(height, request);
    for (const slot of slots) {
      let slotFailures = 0;
      let wait = 1100;
      for (;;) {
        await delay(wait, request);
        try {
          const batch = await readBatch(rpcUrl, [slot], request, anchor);
          words.set(slot, batch.words.get(slot)!);
          break;
        } catch (error) {
          if (error instanceof HistoricalProofLimit) {
            wait = Math.min(wait * 2, 4000);
          } else {
            // Even a torn answer consumed a permit. Keep the historical spacing.
            checkProofRetry(error, ++slotFailures);
          }
        }
      }
    }
    return { height, words, provenTime };
  } finally {
    deadline.abort();
  }
}

function address(word: bigint): `0x${string}` {
  if (word >= 1n << 160n) throw new ProofError('evm', 'Invalid address word');
  return `0x${word.toString(16).padStart(40, '0')}`;
}

export async function resolveContentDetailed(
  name: string,
  options: ResolutionOptions
): Promise<DetailedResolution> {
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  signal.throwIfAborted();
  const cancelled = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    return await Promise.race([resolveAtHeight(name, options, signal), cancelled]);
  } finally {
    controller.abort();
  }
}

async function resolveAtHeight(
  name: string,
  { rpcUrl, chainId, resolver = NAMES_RESOLVER, headers, allowSameOrigin }: ResolutionOptions,
  signal: AbortSignal
): Promise<DetailedResolution> {
  if (resolver.toLowerCase() !== NAMES_RESOLVER)
    throw new TypeError('Name liveness requires the native resolver at 0x1028');
  if (typeof headers.timeAt !== 'function')
    throw new TypeError(
      'Add HeaderSource.timeAt(height) returning Unix seconds as bigint'
    );
  checkChainId(chainId, headers.chainId);
  if (headers.rpc && new URL(rpcUrl).origin === headers.rpc.origin && allowSameOrigin !== true)
    throw new TypeError('Proof and header RPCs have the same origin. Use independent RPCs.');
  const labels = normalize(name).split('.');
  if (labels.length < 2 || labels.length > 10 || labels.at(-1) !== 'pax')
    throw new TypeError('Expected a .pax name with at most eight subnames');
  const nodes = labels.slice(0, -1).map((_, i) => namehash(labels.slice(i).join('.')));
  const node = nodes[0]!;
  const expirySlot = tokenExpirySlot(labelhash(labels.at(-2)!));
  const slots = [
    contenthashSlot(node),
    expirySlot,
    gracePeriodSlot(),
    nodeResolverSlot(node),
    nodeOwnerSlot(node),
    ...nodes.flatMap((level) => [
      nodeVersionSlot(level),
      nodeParentSlot(level),
      nodeParentVersionSlot(level),
    ]),
  ];
  const { height, words, provenTime } = await readWords(rpcUrl, slots, headers, signal);
  const word = (slot: string) => words.get(slot)!;
  if (typeof provenTime !== 'bigint' || provenTime < 0n)
    throw new TypeError('Expected nonnegative Unix seconds from HeaderSource.timeAt');
  const expiry = word(expirySlot);
  const grace = word(gracePeriodSlot());
  const endTime = expiry + grace;
  const facts = {
    height,
    provenTime,
    expiry,
    endTime,
    owner: address(word(nodeOwnerSlot(node))),
    resolver: address(word(nodeResolverSlot(node))),
  };
  const refuse = (reason: ResolutionFailureReason): DetailedResolution => ({
    ...facts,
    status: 'unresolved',
    reason,
  });
  if (!grace) return refuse('names_not_active');
  if (
    !expiry ||
    nodes.some((level) => !word(nodeVersionSlot(level)) || !word(nodeParentSlot(level)))
  )
    return refuse('never_made');
  if (provenTime > endTime) return refuse('ended');
  for (const [index, level] of nodes.entries()) {
    const parent = nodes[index + 1];
    if (
      word(nodeParentSlot(level)) !== BigInt(parent ?? namehash('pax')) ||
      word(nodeParentVersionSlot(level)) !== (parent ? word(nodeVersionSlot(parent)) : 0n)
    )
      return refuse('parent_changed_hands');
  }
  if (BigInt(facts.resolver) && facts.resolver !== NAMES_RESOLVER)
    return refuse('resolver_elsewhere');
  const digest = word(contenthashSlot(node));
  if (!digest) return refuse('no_digest');
  return {
    ...facts,
    status: 'resolved',
    resolution: {
      digest: `0x${digest.toString(16).padStart(64, '0')}`,
      height,
      provenTime,
      endTime,
      verified: true,
    },
  };
}

export async function resolveContent(
  name: string,
  options: ResolutionOptions
): Promise<ContentResolution | null> {
  const result = await resolveContentDetailed(name, options);
  return result.status === 'resolved' ? result.resolution : null;
}

/** Reads consensus RPC headers; callers must trust the RPC until signature verification is added. */
export function tendermintHeaders(
  url: string,
  { chainId }: { chainId: string }
): Required<HeaderSource> {
  async function read(height?: bigint, signal?: AbortSignal) {
    if (height !== undefined && height <= 0n)
      throw new RangeError('Header height must be positive');
    const header = record((await signedHeaderAt(url, height, signal)).header);
    checkChainId(chainId, header.chain_id);
    if (height !== undefined && heightOf(header.height) !== height)
      throw new Error('Consensus RPC returned the wrong header height');
    return header;
  }
  function hash(header: Record<string, unknown>) {
    if (
      typeof header.app_hash !== 'string' ||
      header.app_hash.length !== 64 ||
      !/^[0-9a-fA-F]+$/.test(header.app_hash)
    )
      throw new TypeError('Header app_hash must be 32 bytes encoded as hex');
    return hexToBytes(header.app_hash);
  }
  return {
    chainId,
    rpc: { origin: new URL(url).origin, kind: 'consensus' },
    async latestCommit(signal) {
      const header = await read(undefined, signal);
      return { height: heightOf(header.height), appHash: hash(header) };
    },
    async appHashAt(height, signal) {
      return hash(await read(height, signal));
    },
    async timeAt(height, signal) {
      const header = await read(height, signal);
      if (typeof header.time !== 'string') throw new TypeError('Missing header time');
      return headerSeconds(header.time);
    },
  };
}
