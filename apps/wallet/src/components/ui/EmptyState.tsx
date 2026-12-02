'use client';

import { motionEase } from '@/theme/motion';

import { motionDurations } from '@/theme/motion';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { cn } from '@/lib/cn';
import { IconDisc } from './disc';
import { FOCUS, TYPE } from './kit-styles';
import { Button } from './primitives';

type EmptyIcon =
  | 'inbox'
  | 'activity'
  | 'search'
  | 'contacts'
  | 'wallet'
  | 'swap'
  | 'bell'
  | 'chart';

const ICON_MAP: Record<EmptyIcon, { name: string }> = {
  inbox: { name: 'arrow-up-right' },
  activity: { name: 'activity' },
  search: { name: 'search' },
  contacts: { name: 'user' },
  wallet: { name: 'wallet' },
  swap: { name: 'refresh' },
  bell: { name: 'bell' },
  chart: { name: 'chart' },
};

interface EmptyStateProps {
  icon?: EmptyIcon;
  title: string;
  subtitle?: string;
  /** A button (`onClick`) or a link (`href`). */
  action?: { label: string; onClick?: () => void; href?: string };
  /** `data-role` of the title, for pages and checks that find it. */
  titleRole?: string;
  className?: string;
  compact?: boolean;
}

export function EmptyState({
  icon = 'inbox',
  title,
  subtitle,
  action,
  className = '',
  compact = false,
  titleRole = 'empty-title',
}: EmptyStateProps) {
  const ic = ICON_MAP[icon];

  return (
    <motion.div
      initial={{ opacity: 0, y: 'var(--space-2)' }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: motionDurations.quick, ease: motionEase }}
      className={cn('flex flex-col items-center justify-center px-4 text-center', compact ? 'py-6' : 'pt-8 pb-10', className)}
    >
      <IconDisc size={compact ? 56 : 96}>
        <SvgIcon name={ic.name} />
      </IconDisc>
      <p data-role={titleRole} className={cn('mt-6 text-pax-primary', TYPE.title3)}>
        {title}
      </p>
      {subtitle && <p className={cn('mt-2 max-w-copy-320 text-pax-secondary', TYPE.callout)}>{subtitle}</p>}
      {action?.href ? (
        <Link
          href={action.href}
          data-ui="empty-action"
          className={cn('mt-6 inline-flex min-h-hit items-center rounded-full px-4 text-pax-action-text active:bg-pax-state-pressed', TYPE.button, FOCUS)}
        >
          {action.label}
        </Link>
      ) : action ? (
        <Button onClick={action.onClick} className="mt-6">
          {action.label}
        </Button>
      ) : null}
    </motion.div>
  );
}
