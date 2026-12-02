'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import { IconButton } from '@/components/ui/controls';
import { FOCUS } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { SHELL_URL } from '@/pwa/caching';

/** Back: history back when this page was reached from inside the app, else the shell (a cold load). */
export function leavePrivacy() {
  const fromApp =
    window.history.length > 1 &&
    typeof document.referrer === 'string' &&
    document.referrer.startsWith(window.location.origin);
  if (fromApp) window.history.back();
  else window.location.replace(SHELL_URL);
}

/** Pushed header (5.2): back chevron and the nav title "Privacy"; glass and blur once the page scrolls. */
export function PrivacyHeader() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 0);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-header mx-auto w-full max-w-column pt-[var(--safe-area-top)] transition-colors duration-fast desktop:hidden',
        scrolled ? 'bg-pax-glass backdrop-blur-[20px]' : 'bg-pax-surface'
      )}
    >
      <div className="relative flex h-header items-center justify-center px-1.5">
        <IconButton label="Back" glyph={24} onClick={leavePrivacy} className="absolute left-1.5 top-0">
          <ChevronLeft aria-hidden="true" />
        </IconButton>
        <p className="text-title font-semibold text-pax-strong">Privacy</p>
      </div>
    </header>
  );
}

/** Desktop: the 32 "Back" link above the page title (the phone uses the header's back control). */
export function PrivacyBackLink() {
  return (
    <button
      type="button"
      onClick={leavePrivacy}
      className={cn(
        'hidden h-8 items-center gap-1 rounded-control text-subhead font-semibold text-pax-action-text desktop:inline-flex',
        FOCUS
      )}
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      Back
    </button>
  );
}
