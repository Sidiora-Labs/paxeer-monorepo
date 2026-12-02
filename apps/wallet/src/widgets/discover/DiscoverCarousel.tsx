'use client';

import { useEffect, useRef, useState } from 'react';
import { Carousel, DotPager } from '@/components/ui';
import { BANNER_SLIDES, FEATURED_APPS, type DiscoverApp } from './discoverApps';
import { FeaturedCard, ImageSlide, useOpenApp } from './DiscoverParts';

const COUNT = FEATURED_APPS.length + BANNER_SLIDES.length;

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

/**
 * Featured carousel: five app cards, then two image slides, with the dot pager under it. Autoplay every
 * `autoPlayMs`, paused while touched, focused or hovered and off under reduced motion; after the last slide it
 * returns to the first.
 */
export function DiscoverCarousel({
  autoPlayMs = 4500,
  onOpen,
}: {
  autoPlayMs?: number;
  onOpen?: (app: DiscoverApp) => void;
}) {
  const openApp = useOpenApp();
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (held || reducedMotion()) return;
    const timer = window.setTimeout(() => {
      const track = host.current?.querySelector<HTMLElement>('[data-ui="carousel"]');
      const slides = track ? Array.from(track.children as HTMLCollectionOf<HTMLElement>) : [];
      const next = (active + 1) % COUNT;
      const target = slides[next];
      if (!track || !target) return;
      track.scrollTo({ left: target.offsetLeft - slides[0].offsetLeft, behavior: 'smooth' });
      setActive(next);
    }, autoPlayMs);
    return () => window.clearTimeout(timer);
  }, [active, held, autoPlayMs]);

  return (
    <div
      ref={host}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onTouchStart={() => setHeld(true)}
      onTouchEnd={() => setHeld(false)}
      onFocusCapture={(event) => {
        setHeld(true);
        // A slide reached by keyboard scrolls into the track's view.
        const track = host.current?.querySelector<HTMLElement>('[data-ui="carousel"]');
        const slides = track ? Array.from(track.children as HTMLCollectionOf<HTMLElement>) : [];
        const index = slides.findIndex((slide) => slide.contains(event.target as Node));
        if (!track || index < 0) return;
        track.scrollTo({ left: slides[index].offsetLeft - slides[0].offsetLeft, behavior: 'auto' });
        setActive(index);
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false);
      }}
    >
      <Carousel
        label="Featured apps"
        onIndexChange={(index) => setActive(Math.max(0, Math.min(COUNT - 1, index)))}
      >
        {FEATURED_APPS.map((app, index) => (
          <FeaturedCard
            key={app.id}
            app={app}
            index={index}
            count={COUNT}
            onOpen={onOpen ?? openApp}
          />
        ))}
        {BANNER_SLIDES.map((slide, index) => (
          <ImageSlide
            key={slide.src}
            src={slide.src}
            alt={slide.alt}
            index={FEATURED_APPS.length + index}
            count={COUNT}
          />
        ))}
      </Carousel>
      <DotPager count={COUNT} active={active} className="mt-4" />
    </div>
  );
}
