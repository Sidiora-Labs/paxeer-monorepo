'use client';

import { useEffect, useRef, useState } from 'react';
import { Carousel, DotPager } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { DISCOVER_MESSAGES, BANNER_SLIDES, FEATURED_APPS, type DiscoverApp } from './discoverApps';
import { FeaturedCard, ImageSlide, useOpenApp } from './DiscoverParts';

const COUNT = FEATURED_APPS.length + BANNER_SLIDES.length;

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

/**
 * Featured apps and artwork share the tallest slide height. Autoplay pauses during interaction,
 * in a hidden document and under reduced motion.
 */
export function DiscoverCarousel({
  autoPlayMs = 4500,
  onOpen,
}: {
  autoPlayMs?: number;
  onOpen?: (app: DiscoverApp) => void;
}) {
  const openApp = useOpenApp();
  const { locale } = useLocale();
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [touching, setTouching] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' && !document.hidden);
  const [reduce, setReduce] = useState(reducedMotion);
  const paused = hovered || touching || focused || !visible || reduce;

  useEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const visibility = () => setVisible(!document.hidden);
    const preference = () => setReduce(motion?.matches === true);
    document.addEventListener('visibilitychange', visibility);
    motion?.addEventListener('change', preference);
    visibility();
    preference();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      motion?.removeEventListener('change', preference);
    };
  }, []);

  useEffect(() => {
    if (paused || autoPlayMs <= 0) return;
    const timer = window.setTimeout(() => {
      const track = host.current?.querySelector<HTMLElement>('[data-ui="carousel"]');
      const slides = track ? Array.from(track.children as HTMLCollectionOf<HTMLElement>) : [];
      const next = (active + 1) % COUNT;
      const target = slides[next];
      if (!track || !target) return;
      if (document.hidden || reducedMotion() || !track.getClientRects().length) return;
      track.scrollTo({ left: target.offsetLeft - slides[0].offsetLeft, behavior: 'smooth' });
      setActive(next);
    }, autoPlayMs);
    return () => window.clearTimeout(timer);
  }, [active, paused, autoPlayMs]);

  return (
    <div
      ref={host}
      data-discover-autoplay={paused ? 'paused' : 'playing'}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onTouchStart={() => setTouching(true)}
      onTouchEnd={() => setTouching(false)}
      onTouchCancel={() => setTouching(false)}
      onFocusCapture={(event) => {
        setFocused(true);
        // A slide reached by keyboard scrolls into the track's view.
        const track = host.current?.querySelector<HTMLElement>('[data-ui="carousel"]');
        const slides = track ? Array.from(track.children as HTMLCollectionOf<HTMLElement>) : [];
        const index = slides.findIndex((slide) => slide.contains(event.target as Node));
        if (!track || index < 0 || !track.getClientRects().length) return;
        track.scrollTo({
          left: slides[index].offsetLeft - slides[0].offsetLeft,
          behavior: 'auto',
        });
        setActive(index);
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <Carousel
        label={DISCOVER_MESSAGES[locale].featured}
        className="items-stretch desktop:gap-4 desktop:px-0 desktop:scroll-px-0 desktop:[&>*]:w-[calc((100%-1rem)/2)]"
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
