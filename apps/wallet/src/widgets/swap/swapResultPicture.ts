/** Which picture the swap result page shows, from the journal's progress and the classified error. */
import type { SwapProgress } from './swapJournal';
import type { SwapErrorKind } from './prettifyError';

export type SwapResultPicture = 'progress' | 'success' | 'failure' | 'fees' | 'timeout' | 'none';

export interface SwapResultInputs {
  executing: boolean;
  /** The progress picture has been shown for its minimum time. */
  settled: boolean;
  hasIntent: boolean;
  progress: SwapProgress | null;
  errorKind: SwapErrorKind;
  execError: string;
}

/** The progress picture stays at least this long. */
export const MIN_PROGRESS_MS = 600;

export function swapResultPicture(input: SwapResultInputs): SwapResultPicture {
  if (input.executing || !input.settled) return 'progress';
  if (input.hasIntent && input.progress === 'confirmed') return 'success';
  if (input.errorKind === 'gas') return 'fees';
  if (input.errorKind === 'timeout') return 'timeout';
  if (input.hasIntent && input.progress === 'pending') return 'timeout';
  if (input.hasIntent && input.progress !== null) return 'failure';
  if (input.execError) return 'failure';
  return 'none';
}

/** The callout under "Swapping". */
export function progressCallout(input: {
  approvalPending: boolean;
  progress: SwapProgress | null;
  completedLegs: number;
  expectedLegs: number;
  paySymbol: string;
  pair: string;
}): string {
  if (input.approvalPending) return `Approving ${input.paySymbol}`;
  if (input.progress === 'partial')
    return `Step ${input.completedLegs + 1} of ${input.expectedLegs}`;
  return input.pair;
}
