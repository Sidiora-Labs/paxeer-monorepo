import type { Address, Hash, PublicClient, ReplacementReason, WatchBlockNumberParameters } from 'viem';
import { BlockNotFoundError, TransactionReceiptNotFoundError } from 'viem';
import { waitForTransactionReceipt } from 'viem/actions';

let waitId = 0;

function isHash(value: unknown): value is Hash {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

type PendingCall = { from: Address; nonce: number; to: Address | null };

async function findMinedBlock(client: PublicClient, call: PendingCall, first: bigint, latest: bigint, checkActive: () => void) {
  const { from, nonce } = call;
  const zero = BigInt(0);
  const one = BigInt(1);
  const lookback = BigInt(5_000);
  // Reserve the last two reads for the full block and its receipt.
  let remaining = 32 - 2;
  const read = async(height: bigint) => {
    checkActive();
    if (remaining-- <= 0) throw new ReplacementWithoutReceipt();
    const count = await client.getTransactionCount({ address: from, blockNumber: height });
    if (!Number.isSafeInteger(count) || count < 0) throw new ReplacementWithoutReceipt();
    return { height, count };
  };

  if (typeof first !== 'bigint' || typeof latest !== 'bigint' || first < zero || latest < first) throw new ReplacementWithoutReceipt();
  const start = first > zero ? first - one : zero;
  const floor = start > lookback ? start - lookback : zero;
  let lower = await read(start);
  let upper: typeof lower | undefined;
  // If the nonce was already spent, each step also tightens the upper bound.
  for (let step = one; lower.count > nonce; step *= BigInt(2)) {
    if (lower.height === floor) throw new ReplacementWithoutReceipt();
    upper = lower;
    const height = lower.height - step;
    lower = await read(height < floor ? floor : height);
    if (lower.count > upper.count) throw new ReplacementWithoutReceipt();
  }

  if (!upper) {
    // A lagging node may not know the newest blocks. Find the highest one it knows.
    let available = lower;
    let missing = latest + one;
    let height = latest;
    while (height > available.height) {
      const sample = await read(height).catch((error: unknown) => {
        if (error instanceof BlockNotFoundError || (error instanceof Error && /\bblock not found\b/i.test(error.message))) return undefined;
        throw error;
      });
      if (sample) {
        if (sample.count < available.count) throw new ReplacementWithoutReceipt();
        available = sample;
        if (sample.count <= nonce) lower = sample;
        else upper ??= sample;
      } else {
        missing = height;
      }
      height = (available.height + missing) / BigInt(2);
    }
  }

  if (!upper) throw new ReplacementWithoutReceipt();
  while (upper.height - lower.height > one) {
    const middle = await read((lower.height + upper.height) / BigInt(2));
    if (middle.count < lower.count || middle.count > upper.count) throw new ReplacementWithoutReceipt();
    if (middle.count > nonce) upper = middle;
    else lower = middle;
  }

  checkActive();
  const block = await client.getBlock({ blockNumber: upper.height, includeTransactions: true });
  if (block.number !== upper.height) throw new ReplacementWithoutReceipt();
  const sender = from.toLowerCase();
  const tx = block.transactions.find((item) => item.nonce === nonce && item.from.toLowerCase() === sender);
  if (!tx || !isHash(tx.hash)) throw new ReplacementWithoutReceipt();

  // The receipt action compares addresses literally, including for a self-transfer.
  let to = tx.to;
  if (to?.toLowerCase() === sender) to = from;
  else if (to?.toLowerCase() === call.to?.toLowerCase()) to = call.to;
  return { ...block, transactions: [ { ...tx, from, to } ] };
}

export default async function waitForWriteReceipt(client: PublicClient, hash: Hash, signal: AbortSignal) {
  let reason: ReplacementReason | undefined;
  let original: PendingCall | undefined;
  let firstHeight: bigint | undefined;
  let latestHeight: bigint | undefined;
  let nextCheck = Date.now() + 3_000;
  let misses = 0;
  let stopped = signal.aborted;
  // The first receipt probe swallows errors. Keep a bad answer fatal for this attempt.
  let invalidReceipt: InvalidReceipt | undefined;
  const checkActive = () => {
    if (invalidReceipt) throw invalidReceipt;
    if (stopped) throw new Error('Receipt check stopped.');
  };
  let unwatch: (() => void) | undefined;
  const stop = () => {
    stopped = true;
    unwatch?.();
  };
  signal.addEventListener('abort', stop, { once: true });

  // Isolate viem's observer per attempt. All reads use the existing chain client.
  const reader = {
    ...client,
    uid: `${ client.uid }-write-${ ++waitId }`,
    watchBlockNumber({ onBlockNumber, ...options }: WatchBlockNumberParameters) {
      if (stopped) return stop;
      // The receipt action ignores block notifications while fetching a transaction
      // or block. Deliver missed heights in order, waiting for each read to finish.
      let queue = Promise.resolve();
      unwatch = client.watchBlockNumber({
        ...options,
        onBlockNumber(height, previous) {
          firstHeight ??= height;
          latestHeight = height;
          queue = queue.then(() => {
            if (!stopped) return onBlockNumber(height, previous);
          });
        },
      });
      return stop;
    },
    async getTransaction() {
      checkActive();
      const tx = await client.getTransaction({ hash }).catch(() => undefined);
      // End the bounded retries even when the node never saw the pending call.
      if (!tx || tx.hash.toLowerCase() !== hash.toLowerCase() || !Number.isSafeInteger(tx.nonce)) {
        throw new Error('Transaction unavailable.');
      }
      if (tx.blockNumber === null) original = tx;
      return tx;
    },
    async getTransactionReceipt({ hash: id }: { hash: Hash }) {
      checkActive();
      try {
        const receipt = await client.getTransactionReceipt({ hash: id });
        if (
          !isHash(receipt.transactionHash) ||
          receipt.transactionHash.toLowerCase() !== id.toLowerCase() ||
          typeof receipt.blockNumber !== 'bigint' ||
          receipt.blockNumber < BigInt(0) ||
          !isHash(receipt.blockHash)
        ) {
          invalidReceipt = new InvalidReceipt('Invalid transaction receipt.');
          throw invalidReceipt;
        }
        return receipt;
      } catch (error) {
        // A replacement may predate the first observed block. Require repeated
        // missing receipts paired with an advanced mined nonce, even on lagging nodes.
        if (id === hash && original && !stopped && misses < 3 && error instanceof TransactionReceiptNotFoundError && Date.now() >= nextCheck) {
          const count = await client.getTransactionCount({ address: original.from, blockTag: 'latest' }).catch(() => undefined);
          nextCheck = Date.now() + 3_000;
          misses = count !== undefined && Number.isSafeInteger(count) && count > original.nonce ? misses + 1 : 0;
        }
        throw error;
      }
    },
    async getBlock(options: Parameters<PublicClient['getBlock']>[0]) {
      checkActive();
      if (misses < 3 || !original || firstHeight === undefined || latestHeight === undefined) return client.getBlock(options);

      unwatch?.();
      unwatch = undefined;
      try {
        return await findMinedBlock(client, original, firstHeight, latestHeight, checkActive);
      } catch {
        checkActive();
        throw new ReplacementWithoutReceipt();
      }
    },
  };

  try {
    const receipt = await waitForTransactionReceipt(reader, {
      hash,
      pollingInterval: 1_000,
      retryCount: 2,
      retryDelay: ({ error }) => error instanceof InvalidReceipt ? 0 : 1_000,
      onReplaced: (replacement) => {
        if (replacement.transaction.hash.toLowerCase() !== hash.toLowerCase()) reason = replacement.reason;
      },
    });
    return { status: receipt.status, transactionHash: receipt.transactionHash, reason };
  } catch (error) {
    if (error instanceof ReplacementWithoutReceipt) return { reason: 'replacementWithoutReceipt' as const };
    throw error;
  } finally {
    stop();
    signal.removeEventListener('abort', stop);
  }
}

class ReplacementWithoutReceipt extends Error {}

class InvalidReceipt extends Error {}
