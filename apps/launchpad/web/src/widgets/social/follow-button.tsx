'use client';
import { userFacingMessage } from '@/core/user-facing-error';
import { UserCheck, UserPlus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, IconButton, type ControlSize } from '@/ui/primitives';
import { shortAddress } from '@/utils/format';
import { useFollow } from './use-follow';

export interface FollowButtonProps {
  wallet: string;
  /** Display name used in the accessible name ("Follow hdegroot"); falls back to the short address. */
  handle?: string | null;
  size?: Extract<ControlSize, 'sm' | 'md'>;
  /** quiet: a plain text control with a small icon, as on the first line of a call. */
  variant?: 'text' | 'icon' | 'quiet';
  className?: string;
}

/**
 * Follow control (components.md 50). Secondary "Follow" when not following,
 * accent-soft "Following" that reads "Unfollow" in danger text on hover,
 * aria-pressed mirrors the server state, hidden for the viewer's own wallet,
 * and a signed-out press opens the sign-in modal.
 */
export function FollowButton({ wallet, handle, size = 'sm', variant = 'text', className }: FollowButtonProps) {
  const { stats, following, pending, self, signedIn, toggle } = useFollow(wallet);
  if (self) return null;
  if (stats.state === 'error') return <div><p role="alert">{userFacingMessage(stats.error)}</p><Button variant="secondary" size={size} onClick={stats.retry}>Try again</Button></div>;
  const name = handle?.trim() || shortAddress(wallet);
  const unsupported = stats.state === 'unsupported';
  const loading = stats.state === 'loading' || pending;
  const active = following === true;
  const title = unsupported ? 'Following is not available yet' : undefined;
  const label = active ? `Unfollow ${name}` : `Follow ${name}`;
  const disabled = unsupported || (signedIn && following === null && !loading);

  if (variant === 'icon') {
    return (
      <IconButton
        label={label}
        icon={active ? <UserCheck /> : <UserPlus />}
        variant="round"
        size={size}
        pressed={active}
        loading={loading}
        disabled={disabled}
        title={title}
        onClick={toggle}
        className={className}
      />
    );
  }

  if (variant === 'quiet') {
    return (
      <button
        type="button"
        aria-pressed={active}
        aria-label={label}
        aria-busy={loading || undefined}
        disabled={disabled || loading}
        title={title}
        onClick={toggle}
        className={cn(
          'group inline-flex shrink-0 items-center gap-1 rounded-xs px-1 text-sm font-semibold transition-colors duration-fast disabled:cursor-not-allowed disabled:text-text-disabled [&_svg]:size-icon-sm',
          active ? 'text-text-muted hover:text-danger' : 'text-text-muted hover:text-text',
          className,
        )}
      >
        {active ? <UserCheck aria-hidden="true" /> : <UserPlus aria-hidden="true" />}
        {active ? (
          <>
            <span className="group-hover:hidden">Following</span>
            <span className="hidden group-hover:inline">Unfollow</span>
          </>
        ) : 'Follow'}
      </button>
    );
  }

  return (
    <Button
      variant="secondary"
      size={size}
      loading={loading}
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      title={title}
      onClick={toggle}
      className={cn('group', active && 'bg-accent-soft text-accent hover:bg-danger-soft hover:text-danger', className)}
    >
      {active ? (
        <>
          <span className="group-hover:hidden">Following</span>
          <span className="hidden group-hover:inline">Unfollow</span>
        </>
      ) : 'Follow'}
    </Button>
  );
}

export default FollowButton;
