'use client';

import type { ReactNode } from 'react';

export interface SettingsPageProps {
  /** Opens a Settings page by slug (`network/rpc`, `preferences/currency`, ...). */
  onOpenPage?(slug: string): void;
  /** Confirms a saved choice (the shell toast). */
  notify?(title: string): void;
  /** Closes the page when a choice ends it (the desktop popover of currency and language). */
  onDone?(): void;
  /**
   * The page's own h2 heading. In the shell the sheet header already renders the title
   * as the heading, so the shell pages pass false.
   */
  showHeading?: boolean;
}

/**
 * Column of a Settings page: 16 below the band, groups 24 apart, bottom pad 16 + inset. In a
 * desktop pane the pane's heading and the groups share one left edge (no inline pad).
 */
export function SettingsPageFrame({
  title,
  showHeading = true,
  pinnedPad = false,
  children,
}: {
  title: string;
  showHeading?: boolean;
  /** Leaves room for a pinned action area (48 + 16 + 16 + inset). */
  pinnedPad?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-settings-page={title}
      className={`flex flex-col gap-6 px-4 pt-4 [[data-shell-pane]_&]:px-0 ${
        pinnedPad ? 'pb-[calc(env(safe-area-inset-bottom)+136px)]' : 'pb-[calc(env(safe-area-inset-bottom)+16px)]'
      }`}
    >
      {showHeading ? <h2 className="sr-only">{title}</h2> : null}
      {children}
    </div>
  );
}
