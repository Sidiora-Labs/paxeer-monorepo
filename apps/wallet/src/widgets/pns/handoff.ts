/**
 * One-push hand-over into the Names page: an initial query and the autofocus wish, held in memory (never in the
 * URL). Shell gap: the shell has no per-push state, so the Discover views set it here right before `push`.
 */
type Handed = { query: string; focus: boolean; tab?: 'register' | 'mynames' };
let pending: Handed | null = null;

export function handPnsQuery(query: string, focus = true, tab?: Handed['tab']): void {
  pending = { query, focus, tab };
}

/** Takes the hand-over once; later reads return null. */
export function takePnsQuery(): Handed | null {
  const value = pending;
  pending = null;
  return value;
}
