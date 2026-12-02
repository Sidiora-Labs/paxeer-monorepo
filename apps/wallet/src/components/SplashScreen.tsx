'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { motionDurations } from '@/theme/motion';

// ── Splash ────────────────────────────────────────────────────────────────────

const SPLASH_MS = Math.min(motionDurations.splash * 1000, 400);
const EXIT_MS = Math.min(motionDurations.exit * 1000, 200);

interface SplashScreenProps {
  children: React.ReactNode;
}

/**
 * Covers the first paint of a cold load: the wallet's 64 mark centred on the page colour, nothing else.
 * Fades out linearly after SPLASH_MS over EXIT_MS and unmounts. Never shown under reduced motion, and never
 * in the desktop interface (the shell's gate covers that load instead).
 */
export function SplashScreen({ children }: SplashScreenProps) {
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<'visible' | 'gone'>('visible');

  useEffect(() => {
    if (reducedMotion) {
      setPhase('gone');
      return;
    }
    const timer = setTimeout(() => setPhase('gone'), SPLASH_MS);
    return () => clearTimeout(timer);
  }, [reducedMotion]);

  return (
    <>
      <AnimatePresence>
        {/* Rendered the same on the server and the first client pass; reduced motion hides it by CSS and the
            effect removes it at once. */}
        {phase !== 'gone' && (
          <motion.div
            key="splash"
            data-view="splash"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : EXIT_MS / 1000, ease: 'linear' }}
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-splash flex items-center justify-center overflow-hidden bg-pax-page motion-reduce:hidden desktop:hidden"
          >
            {/* Artwork slot `brand-mark`, 64 x 64. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/wallet/paxport_wallet.png"
              alt=""
              width={64}
              height={64}
              className="size-16 object-contain"
            />
          </motion.div>
        )}
      </AnimatePresence>
      {children}
    </>
  );
}
