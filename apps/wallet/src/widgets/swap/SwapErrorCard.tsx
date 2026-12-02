'use client';

/**
 * Inline error notice with friendly copy mapped from a raw revert or exception: a refusal is a warning, a failure is
 * destructive and says what happened to the funds.
 *
 * Also accepts a precomputed `pretty` object for cases where the caller already mapped the error.
 */

import { Notice } from '@/components/ui';
import { type PrettyError, describeSwapError } from './prettifyError';

export interface SwapErrorCardProps {
  error: string;
  pretty?: PrettyError;
}

export function SwapErrorCard({ error, pretty }: SwapErrorCardProps) {
  const described = describeSwapError(error);
  const { title, reason, tip } = pretty ?? described;
  return (
    <Notice tone={described.tone} title={title} className="mt-3">
      {reason} {described.funds} {tip}
    </Notice>
  );
}
