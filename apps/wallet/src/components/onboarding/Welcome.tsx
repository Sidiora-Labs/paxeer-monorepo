'use client';

import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import { FootnoteLink } from '@/components/ui/controls';
import { DotPager, Notice } from '@/components/ui/feedback';
import { Carousel } from '@/components/ui/media';
import { Button, ButtonPair } from '@/components/ui/primitives';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useInterface } from '@/theme/interface';
import { OnboardingArt } from './OnboardingArt';
import { FRAME_BODY, FRAME_TITLE, OnboardingFrame } from './OnboardingFrame';
import { useOnboardingCopy } from './onboarding-copy';

export const EMBEDDED_UNCONFIGURED = 'The embedded wallet is not configured on this build.';

export interface WelcomeProps {
  embeddedAvailable: boolean;
  configError: string | null;
  /** The self-custody way in has something to offer (an encrypted wallet on this device or a browser wallet). */
  selfCustodyAvailable: boolean;
  busy: boolean;
  error: string | null;
  deviceOptions?: ReactNode;
  onEmbedded: () => void;
  onSelfCustody: () => void;
}

const PAGE_COUNT = 3;

/** Welcome (step 0 of the onboarding frame): a three-page carousel and the two ways in. */
export function Welcome({
  embeddedAvailable,
  configError,
  selfCustodyAvailable,
  busy,
  error,
  onEmbedded,
  deviceOptions,
  onSelfCustody,
}: WelcomeProps) {
  const copy = useOnboardingCopy();
  const desktop = useInterface() === 'desktop';
  const [page, setPage] = useState(0);
  const host = useRef<HTMLDivElement>(null);

  // Kit gap (carousel 6.54): the carousel region is not in the focus order and has no arrow-key paging.
  // The page makes the region focusable and pages it with the arrow keys.
  useEffect(() => {
    const region = host.current?.querySelector<HTMLElement>('[data-ui="carousel"]');
    if (region && region.tabIndex < 0) region.tabIndex = 0;
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const region = host.current?.querySelector<HTMLElement>('[data-ui="carousel"]');
    if (!region) return;
    event.preventDefault();
    const rtl = getComputedStyle(region).direction === 'rtl';
    const forward = (event.key === 'ArrowRight') !== rtl;
    region.scrollBy({
      left: (forward ? 1 : -1) * (rtl ? -1 : 1) * region.clientWidth,
      behavior: 'smooth',
    });
  };

  const pages = [
    { title: copy.welcomeTitle, body: copy.welcomeBody, heading: 'h1' as const },
    { title: copy.welcomePage2Title, body: copy.welcomePage2Body, heading: 'h2' as const },
    { title: copy.welcomePage3Title, body: copy.welcomePage3Body, heading: 'h2' as const },
  ];

  const footnote = embeddedAvailable ? (
    <>
      {copy.acceptTerms}{' '}
      <FootnoteLink href="/wallet/privacy/" className="-my-[13px] align-baseline">
        {copy.privacyPolicy}
      </FootnoteLink>
    </>
  ) : (
    <span className="text-pax-secondary">
      {copy.unavailable} — {configError ?? EMBEDDED_UNCONFIGURED}
    </span>
  );

  return (
    <OnboardingFrame
      view="welcome"
      fixed={!desktop}
      pinnedFootnote={footnote}
      pinnedAccessory={
        error ? (
          <Notice tone="error" className="mb-1">
            {error}
          </Notice>
        ) : undefined
      }
      pinned={
        <ButtonPair vertical>
          {deviceOptions}
          <Button
            variant="primary"
            size="block"
            className="pax-wallet-choice"
            disabled={!embeddedAvailable || busy}
            onClick={onEmbedded}
          >
            {copy.signInChoice}
          </Button>
          <Button
            variant="text"
            size="block"
            disabled={!selfCustodyAvailable || busy}
            onClick={onSelfCustody}
          >
            {copy.selfCustodyChoice}
          </Button>
        </ButtonPair>
      }
    >
      {desktop ? (
        <div className="flex flex-col items-center text-center">
          <div className="size-40">
            <OnboardingArt index={0} />
          </div>
          <h1 className={cn(FRAME_TITLE, 'mt-6')}>{copy.welcomeTitle}</h1>
          <p className={FRAME_BODY}>{copy.welcomeBody}</p>
        </div>
      ) : (
        <div ref={host} onKeyDown={onKeyDown} className="-mx-4 flex min-h-0 flex-1 flex-col">
          <Carousel
            label={copy.introduction}
            full
            onIndexChange={setPage}
            className="min-h-0 flex-1"
          >
            {pages.map((item, index) => {
              const Heading = item.heading;
              return (
                <div
                  key={index}
                  role="group"
                  aria-roledescription="slide"
                  aria-label={`${index + 1} of ${PAGE_COUNT}`}
                  className="flex h-full flex-col"
                >
                  <div className="flex min-h-0 flex-1 items-center justify-center pb-6">
                    <div className="h-full max-h-[272px] w-full px-4 py-4">
                      <OnboardingArt index={index as 0 | 1 | 2} />
                    </div>
                  </div>
                  <div className="px-4 text-center">
                    <Heading className={cn(TYPE.title1, 'text-pax-strong')}>{item.title}</Heading>
                    <p
                      className={cn(
                        TYPE.callout,
                        'mx-auto mt-2 min-h-[42px] max-w-copy-320 text-pax-secondary'
                      )}
                    >
                      {item.body}
                    </p>
                  </div>
                </div>
              );
            })}
          </Carousel>
          <div
            className="shrink-0 pt-4"
            style={{
              height: deviceOptions
                ? 'calc(194px + var(--size-row-tall) + var(--space-2) + var(--safe-area-bottom))'
                : 'calc(194px + var(--safe-area-bottom))',
            }}
          >
            <DotPager count={PAGE_COUNT} active={Math.min(page, PAGE_COUNT - 1)} />
          </div>
        </div>
      )}
    </OnboardingFrame>
  );
}
