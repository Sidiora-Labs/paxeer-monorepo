'use client';

import { cn } from '@/lib/utils';
import { MEDIA_RULES } from './media-validation';

export function MediaRuleLegend({ className }: { className?: string }) {
  return (
    <div dir="ltr" className={cn('text-start text-xs text-text-faint', className)}>
      <p>{MEDIA_RULES.format} · {MEDIA_RULES.size} · {MEDIA_RULES.video}</p>
      <p>{MEDIA_RULES.shape} · {MEDIA_RULES.resolution}</p>
    </div>
  );
}
