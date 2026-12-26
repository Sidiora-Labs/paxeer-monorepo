import type { Address, Hash, PublicClient, ReplacementReason, WatchBlockNumberParameters } from 'viem';
import { TransactionReceiptNotFoundError } from 'viem';
import { waitForTransactionReceipt } from 'viem/actions';

let waitId = 0;

function isHash(value: unknown): value is Hash {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

export default async function waitForWriteReceipt(client: PublicClient, hash: Hash, signal: AbortSignal) {
  let reason: ReplacementReason | undefined;
  let original: { from: Address; nonce: number } | undefined;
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
        if (id === hash && original && !stopped && error instanceof TransactionReceiptNotFoundError && Date.now() >= nextCheck) {
          const count = await client.getTransactionCount({ address: original.from, blockTag: 'latest' }).catch(() => undefined);
          nextCheck = Date.now() + 3_000;
          misses = count !== undefined && count > original.nonce ? misses + 1 : 0;
        }
        throw error;
      }
    },
    async getBlock(options: Parameters<PublicClient['getBlock']>[0]) {
      checkActive();
      if (misses < 3 || !original || firstHeight === undefined || latestHeight === undefined) return client.getBlock(options);

      // Widen the final replacement check and let the receipt action classify the match.
      const { from, nonce } = original;
      const start = firstHeight > BigInt(0) ? firstHeight - BigInt(1) : firstHeight;
      const latest = latestHeight;
      for (let height = start; height <= latest && height < start + BigInt(20); height++) {
        checkActive();
        const block = await client.getBlock({ blockNumber: height, includeTransactions: true }).catch(() => undefined);
        if (block?.transactions.some((tx) => tx.from === from && tx.nonce === nonce)) return block;
      }
      throw new ReplacementWithoutReceipt();
    },
  };

  try {
    const receipt = await waitForTransactionReceipt(reader, {
      hash,
      pollingInterval: 1_000,
      retryCount: 2,
      retryDelay: ({ error }) => error instanceof InvalidReceipt ? 0 : 1_000,
      onReplaced: (replacement) => {
        reason = replacement.reason;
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
