import type { Address, Hash, PublicClient, ReplacementReason, WatchBlockNumberParameters } from 'viem';
import { TransactionReceiptNotFoundError } from 'viem';
import { waitForTransactionReceipt } from 'viem/actions';

let waitId = 0;

export default async function waitForWriteReceipt(client: PublicClient, hash: Hash, signal: AbortSignal) {
  let reason: ReplacementReason | undefined;
  let original: { from: Address; nonce: number } | undefined;
  let nextCheck = Date.now() + 3_000;
  let misses = 0;
  let stopped = signal.aborted;
  const checkActive = () => {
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
        return await client.getTransactionReceipt({ hash: id });
      } catch (error) {
        // A replacement may predate the first observed block. Require repeated
        // missing receipts paired with an advanced mined nonce, even on lagging nodes.
        if (id === hash && original && !stopped && error instanceof TransactionReceiptNotFoundError && Date.now() >= nextCheck) {
          const count = await client.getTransactionCount({ address: original.from, blockTag: 'latest' }).catch(() => undefined);
          nextCheck = Date.now() + 3_000;
          misses = count !== undefined && count > original.nonce ? misses + 1 : 0;
          if (misses === 3) throw new ReplacementWithoutReceipt();
        }
        throw error;
      }
    },
    getBlock(options: Parameters<PublicClient['getBlock']>[0]) {
      checkActive();
      return client.getBlock(options);
    },
  };

  try {
    const receipt = await waitForTransactionReceipt(reader, {
      hash,
      pollingInterval: 1_000,
      retryCount: 2,
      retryDelay: 1_000,
      onReplaced: (replacement) => {
        reason = replacement.reason;
      },
    });
    return { status: receipt.status, transactionHash: receipt.transactionHash, reason };
  } catch (error) {
    if (error instanceof ReplacementWithoutReceipt) return { reason: 'replaced' as const };
    throw error;
  } finally {
    stop();
    signal.removeEventListener('abort', stop);
  }
}

class ReplacementWithoutReceipt extends Error {}
