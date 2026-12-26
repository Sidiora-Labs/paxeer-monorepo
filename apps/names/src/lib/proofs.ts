import type { DetailedResolution } from '@sidioralabs/paxeer-names';

type Load = (signal: AbortSignal) => Promise<DetailedResolution>;
type CachedProof = {
  proof: DetailedResolution & { status: 'resolved' };
  reuseUntil: number;
};
const maxPending = 64;
const normalWindow = 5000;
const slowWindow = 15_000;
export class ProofCapacityError extends Error {}

export function shareProofs(clock = Date.now) {
  const recent = new Map<string, CachedProof>();
  const pending = new Map<string, Promise<DetailedResolution>>();

  function fresh({ proof, reuseUntil }: CachedProof, now: number) {
    return Number(proof.provenTime) * 1000 <= now &&
      now < reuseUntil && now < Number(proof.endTime) * 1000;
  }

  return async function read(key: string, load: Load, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const cached = recent.get(key);
    if (cached && fresh(cached, clock())) return cached.proof;
    recent.delete(key);

    let proof = pending.get(key);
    if (!proof) {
      // Reserve room only for new names. A retry can always join its read.
      if (pending.size >= maxPending) throw new ProofCapacityError('Too many pending proofs');
      const controller = new AbortController();
      const started = clock();
      proof = load(controller.signal).then((result) => {
        if (result.status === 'resolved' && result.resolution.verified === true) {
          const arrived = clock();
          const reuseUntil = arrived - started > normalWindow
            ? arrived + slowWindow
            : Number(result.provenTime) * 1000 + normalWindow;
          const entry = { proof: result, reuseUntil };
          if (fresh(entry, arrived)) {
            if (recent.size >= 512) recent.delete(recent.keys().next().value!);
            recent.set(key, entry);
          }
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
