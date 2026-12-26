import type { DetailedResolution } from '@sidioralabs/paxeer-names';

type Load = (signal: AbortSignal) => Promise<DetailedResolution>;
type Flight = {
  controller: AbortController;
  readers: number;
  proof: Promise<DetailedResolution>;
};

export function shareProofs(clock = Date.now) {
  const recent = new Map<string, DetailedResolution & { status: 'resolved' }>();
  const pending = new Map<string, Flight>();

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

    let flight = pending.get(key);
    if (!flight) {
      const controller = new AbortController();
      const proof = load(controller.signal).then((result) => {
        if (!controller.signal.aborted && result.status === 'resolved' &&
            result.resolution.verified && fresh(result)) {
          if (recent.size >= 512) recent.delete(recent.keys().next().value!);
          recent.set(key, result);
        }
        return result;
      });
      flight = { controller, proof, readers: 0 };
      pending.set(key, flight);
    }
    flight.readers++;
    let cancel: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener('abort', cancel, { once: true });
    });
    try {
      return await Promise.race([flight.proof, aborted]);
    } finally {
      signal?.removeEventListener('abort', cancel!);
      if (--flight.readers === 0) {
        pending.delete(key);
        flight.controller.abort();
      }
    }
  };
}
