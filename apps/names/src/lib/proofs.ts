import type { DetailedResolution } from '@sidioralabs/paxeer-names';

type Load = (signal: AbortSignal) => Promise<DetailedResolution>;
const maxPending = 64;
export class ProofCapacityError extends Error {}

export function shareProofs(clock = Date.now) {
  const recent = new Map<string, DetailedResolution & { status: 'resolved' }>();
  const pending = new Map<string, Promise<DetailedResolution>>();

  // Bound both the lifetime and number of successful proofs. A slow proof
  // has already used some or all of its reuse window when it arrives.
  function fresh(proof: DetailedResolution) {
    const now = clock();
    const age = now - Number(proof.provenTime) * 1000;
    return age >= 0 && age < 5000 && now < Number(proof.endTime) * 1000;
  }

  return async function read(key: string, load: Load, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const cached = recent.get(key);
    if (cached && fresh(cached)) return cached;
    recent.delete(key);

    let proof = pending.get(key);
    if (!proof) {
      // Reserve room only for new names. A retry can always join its read.
      if (pending.size >= maxPending) throw new ProofCapacityError('Too many pending proofs');
      const controller = new AbortController();
      proof = load(controller.signal).then((result) => {
        if (result.status === 'resolved' && result.resolution.verified && fresh(result)) {
          if (recent.size >= 512) recent.delete(recent.keys().next().value!);
          recent.set(key, result);
        }
        return result;
      }).finally(() => {
        pending.delete(key);
        controller.abort();
      });
      pending.set(key, proof);
    }
    // The kit owns the deadline. Losing a reader only ends that reader's wait.
    if (!signal) return proof;
    let cancel: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      return await Promise.race([proof, aborted]);
    } finally {
      signal.removeEventListener('abort', cancel!);
    }
  };
}
