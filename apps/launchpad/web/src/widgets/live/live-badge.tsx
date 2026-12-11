'use client';
import { StatusBadge } from '@/ui/primitives';
import { cn } from '@/lib/utils';

export interface LiveBadgeProps {
  /**
   * `pill`: outlined LIVE pill. `dot`: accent dot plus "Live" text for inline rows.
   * `tag`: accent-filled LIVE tag with dark text, for the live page's hero panel and stream pictures.
   */
  variant?: 'pill' | 'dot' | 'tag';
  size?: 'sm' | 'md';
  className?: string;
}

export function LiveBadge({ variant = 'pill', size = 'sm', className }: LiveBadgeProps) {
  if (variant === 'tag') {
    return (
      <span
        data-live-tag=""
        className={cn('inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-direction bg-accent px-1.5 text-2xs font-bold leading-none text-on-accent', className)}
      >
        LIVE
      </span>
    );
  }
  return (
    <StatusBadge status="live" dot={variant === 'dot'} size={size} className={className}>
      {variant === 'dot' ? 'Live' : 'LIVE'}
    </StatusBadge>
  );
}
