import type { ProofReason } from '@/widgets/lock';

type AskProof<P> = (
  reason: ProofReason,
  options?: { readonly previousError?: unknown }
) => Promise<P | null>;

function isPinRetry(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = (error as { code: unknown }).code;
  return code === 'PIN_REFUSED' || code === 'PIN_WAITING';
}

/**
 * Asks for a proof and runs `call` with it. A refused PIN or a provider wait re-opens the prompt with that error
 * (the prompt shows the wrong-PIN line or the wait); the provider checks and counts, not this page. Resolves
 * `{ done: false }` when the person cancels; any other error is thrown to the caller.
 */
export async function withProof<P, T>(
  proof: AskProof<P>,
  reason: ProofReason,
  call: (given: P) => Promise<T>,
  initialProof?: P
): Promise<{ done: true; value: T } | { done: false }> {
  let given = initialProof ?? (await proof(reason));
  while (given) {
    try {
      return { done: true, value: await call(given) };
    } catch (error) {
      if (!isPinRetry(error)) throw error;
      given = await proof(reason, { previousError: error });
    }
  }
  return { done: false };
}
