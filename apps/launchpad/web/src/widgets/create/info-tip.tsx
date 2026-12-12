'use client';

import { Info } from 'lucide-react';
import { Tooltip } from '@/ui/primitives';

/**
 * A focusable info glyph whose tooltip carries the long explainer copy. It sits in a line of text, so on
 * phones it keeps its drawn size and the line's height and takes a 44 px hit area instead.
 */
export function InfoTip({ label, content }: { label: string; content: string }) {
  return (
    <Tooltip content={content}>
      <button type="button" aria-label={label} data-keeps-size className="sl-hit-area inline-flex size-4 items-center justify-center rounded-pill text-text-faint hover:text-text focus-visible:outline-2 focus-visible:outline-focus">
        <Info aria-hidden="true" className="size-icon-sm" />
      </button>
    </Tooltip>
  );
}
