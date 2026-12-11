'use client';
import { useCallback, useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Button, NoticeBar } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import type { Loadable } from '@/core/market/unsupported';
import { technicalDetail } from '@/core/user-facing-error';
import { openAuthModal } from '@/shell/auth-modal-store';
import { bountyTabCopy, type BountyTab } from './bounties-tabs';

type Availability = Loadable<{ generatedAt: string }>;

export const createBountyHref = '/bounties/new';
/** Same reason the create form passes to the sign-in modal. */
export const createBountySignInReason = 'Sign in with your wallet to create a bounty';

export interface CreateGateNotice {
  message: string;
  detail: string | null;
}

/**
 * Honest copy for a create attempt the service cannot take right now. Null
 * when the probe answered and creating can go ahead.
 */
export function createBlockedNotice(availability: Availability): CreateGateNotice | null {
  switch (availability.state) {
    case 'ready':
      return null;
    case 'loading':
      return { message: 'Still checking, try again in a moment', detail: null };
    case 'unsupported':
      return {
        message: "Creating bounties isn't available yet",
        detail: technicalDetail(availability.operation, availability.status),
      };
    case 'error':
      return { message: "Can't create a bounty right now, try again", detail: null };
  }
}

export interface CreateBountyGate {
  /** The service answered and a session is signed in: the CTA navigates to the create page. */
  ready: boolean;
  /** Set after a blocked click; the CTA itself is never disabled. */
  notice: CreateGateNotice | null;
  /**
   * Click handler when the CTA cannot navigate: opens the shared sign-in modal
   * when only the session is missing, otherwise shows the notice for the
   * current service state.
   */
  attempt(): void;
  dismiss(): void;
}

/**
 * Gates the create action at click time instead of disabling the call to
 * action. Posting needs a signed-in wallet session, the same check the create
 * form makes, so a signed-out click opens the existing sign-in modal.
 */
export function useCreateBountyGate(
  availability: Availability,
  signedIn: boolean
): CreateBountyGate {
  const [attempted, setAttempted] = useState(false);
  const blocked = createBlockedNotice(availability);
  const needsSignIn = blocked === null && !signedIn;
  const attempt = useCallback(() => {
    if (needsSignIn) {
      openAuthModal(createBountySignInReason);
      return;
    }
    setAttempted(true);
  }, [needsSignIn]);
  const dismiss = useCallback(() => setAttempted(false), []);
  return {
    ready: blocked === null && signedIn,
    notice: attempted ? blocked : null,
    attempt,
    dismiss,
  };
}

/** The create call to action: a link when creating can go ahead, otherwise an enabled button that gates at click time. */
export function CreateBountyButton({
  gate,
  label,
  pill = false,
  variant = 'primary',
  className,
}: {
  gate: CreateBountyGate;
  label: string;
  pill?: boolean;
  variant?: 'primary' | 'secondary';
  className?: string;
}) {
  if (gate.ready)
    return (
      <Button
        variant={variant}
        size="md"
        pill={pill}
        icon={<Plus />}
        href={createBountyHref}
        className={className}
      >
        {label}
      </Button>
    );
  return (
    <Button
      variant={variant}
      size="md"
      pill={pill}
      icon={<Plus />}
      onClick={gate.attempt}
      className={className}
    >
      {label}
    </Button>
  );
}

/**
 * Notice shown after a blocked create attempt. On phones it floats above the
 * "Post bounty" button so it reads where the tap happened; from md it sits in
 * the header row flow.
 */
export function CreateBountyNotice({
  gate,
  className,
}: {
  gate: CreateBountyGate;
  className?: string;
}) {
  if (!gate.notice) return null;
  return (
    <NoticeBar
      tone="warning"
      wrap
      announce
      onDismiss={gate.dismiss}
      className={cn(
        'fixed inset-x-4 bottom-[calc(var(--sl-bounty-notice-bottom)+env(safe-area-inset-bottom,0px)+var(--sl-cookie-banner-height,0px))] z-[var(--sl-z-toast)] md:static md:inset-auto md:z-auto',
        className
      )}
    >
      <span
        title={gate.notice.detail ?? undefined}
        data-operation={gate.notice.detail ?? undefined}
      >
        {gate.notice.message}
      </span>
    </NoticeBar>
  );
}

/** Phone-only "Post bounty" action above the bottom navigation. */
export function CreateBountyFab({ gate }: { gate: CreateBountyGate }) {
  return (
    <div className="fixed bottom-[calc(var(--sl-bottom-nav-height)+var(--sl-space-4)+env(safe-area-inset-bottom,0px)+var(--sl-cookie-banner-height,0px))] right-4 z-[var(--sl-z-sticky)] md:hidden" data-floating-action="" data-testid="post-bounty-fab">
      <CreateBountyButton gate={gate} label="Post bounty" pill className="min-h-control-height-md px-5" />
    </div>
  );
}

export interface BountiesHeaderProps {
  tab: BountyTab;
  gate: CreateBountyGate;
  /** Figure tiles: right-aligned on the title band from lg, two by two on phones. */
  stats?: ReactNode;
  /** Inline text totals (optional, for narrow headers that do not show the tiles). */
  inlineStats?: ReactNode;
  /**
   * Draw the create action under the tiles. The page sets this below xl only
   * (full width on phones); from xl the action heads the side column.
   */
  actionClassName?: string;
  className?: string;
}

/** The screen's main action at full width: 40 px, 8 px radius, accent fill with dark text. */
export const mainActionClass = 'w-full h-10 rounded-xs';

/**
 * Title band: eyebrow, title and one muted line on the left; the four figure
 * tiles on the right from lg. The create action sits at the top of the side
 * column from xl (rendered by the page) and full width under the tiles below
 * xl.
 */
export function BountiesHeader({ tab, gate, stats, inlineStats, actionClassName, className }: BountiesHeaderProps) {
  const copy = bountyTabCopy[tab];
  return (
    <header className={cn('flex flex-col gap-3', className)}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-2xs font-semibold uppercase tracking-[var(--sl-tracking-label)] text-text-faint">
            Bounties
          </p>
          <h1 className="text-2xl font-bold text-text">{copy.title}</h1>
          <p className="text-base text-text-muted">{copy.subtitle}</p>
          {inlineStats ? <div className="pt-1">{inlineStats}</div> : null}
        </div>
        {stats ? <div data-region="bounty-figures" className="min-w-0">{stats}</div> : null}
      </div>
      <div data-region="bounty-header-action" className={cn('md:flex md:justify-end', actionClassName)}>
        <CreateBountyButton gate={gate} label="Create bounty" className={cn(mainActionClass, 'md:w-auto')} />
      </div>
      <CreateBountyNotice gate={gate} className="static inset-x-auto bottom-auto z-auto" />
    </header>
  );
}
