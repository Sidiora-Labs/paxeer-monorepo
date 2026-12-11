'use client';

import type { ReactNode } from 'react';
import { ArrowUpRight, Wallet } from 'lucide-react';
import { launchpadGeometry } from '@/app/presentation-tokens';

/**
 * The frame's own title row (close button plus the visually hidden heading
 * that names the dialog and takes the opening focus) is lifted out of the
 * flow and laid over the top edge, so the centred header below starts right
 * under the handle while the close button stays alone at the top right.
 */
export const SIGN_IN_FRAME_CLASS = [
  'relative',
  '[&>div:first-of-type]:pointer-events-none [&>div:first-of-type]:absolute [&>div:first-of-type]:inset-x-0 [&>div:first-of-type]:top-0 [&>div:first-of-type]:z-[var(--sl-z-raised)]',
  '[&>div:first-of-type>div]:absolute [&>div:first-of-type_button]:pointer-events-auto',
].join(' ');

/** Where the empty state sends someone without a wallet: the product names no wallet of its own, so its help pages. */
export const WALLET_HELP_HREF = '/docs';
export const NO_WALLET_TITLE = 'No wallet found in this browser';

/**
 * Centred header: the mark in a tinted tile, the step's title and its subtitle.
 * The frame keeps the real heading (accessible name, opening focus), so these
 * visible copies are hidden from assistive technology to avoid reading it twice.
 */
export function SignInHeader({ title, subtitle }: { title: ReactNode; subtitle: ReactNode }) {
  return (
    <div data-slot="sign-in-header" className="flex flex-col items-center pb-2 text-center max-md:pt-1">
      <span data-slot="sign-in-mark" className="flex size-12 shrink-0 items-center justify-center rounded-sm bg-accent-soft">
        <img
          src="/Kindle-Launch-logo-dark.png"
          alt=""
          width={launchpadGeometry.images.brand}
          height={launchpadGeometry.images.brand}
          className="size-7"
        />
      </span>
      <p data-slot="sign-in-title" aria-hidden="true" className="mt-4 text-center text-lg font-bold text-text">
        {title}
      </p>
      <p data-slot="sign-in-subtitle" aria-hidden="true" className="mt-2 text-center text-base text-text-muted">
        {subtitle}
      </p>
    </div>
  );
}

/** A rule with centred muted text between two groups of sign-in options. */
export function SignInRule({ children }: { children: ReactNode }) {
  return (
    <div data-slot="sign-in-rule" className="flex items-center gap-3 text-sm text-text-muted">
      <span aria-hidden="true" className="h-px flex-1 bg-surface-3" />
      {children}
      <span aria-hidden="true" className="h-px flex-1 bg-surface-3" />
    </div>
  );
}

/** Shown when there is nothing to press: the explanation and a way to get a wallet. */
export function NoWalletCard({ explanation }: { explanation: ReactNode }) {
  return (
    <section data-slot="sign-in-empty" role="note" aria-label={NO_WALLET_TITLE} className="flex flex-col gap-3 rounded-sm border border-surface-3 p-4">
      <div className="flex flex-col gap-1">
        <p className="flex items-center gap-2">
          <Wallet aria-hidden="true" className="size-icon-lg shrink-0 text-text-muted" />
          <span data-slot="sign-in-empty-title" className="text-base font-bold text-text">{NO_WALLET_TITLE}</span>
        </p>
        <p className="text-sm text-text-muted">{explanation}</p>
      </div>
      <a
        data-slot="sign-in-get-wallet"
        href={WALLET_HELP_HREF}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-10 w-full items-center gap-3 rounded-sm bg-surface-3 px-3 text-base font-semibold text-text transition-colors duration-fast hover:bg-surface-hover"
      >
        <span className="min-w-0 flex-1 truncate">How to get a wallet</span>
        <ArrowUpRight aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
      </a>
    </section>
  );
}
