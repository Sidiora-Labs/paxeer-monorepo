'use client';

import { useState, type ReactNode } from 'react';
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
import { en } from '@/lib/locale/messages';
import { useLegacyImportCopy, useLegacyWalletRecords } from '@/wallet/legacy-wallet';

export const EMBEDDED_UNCONFIGURED = en.entry.onboarding_embeddedUnconfigured;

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
  onLegacy?: () => void;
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
  onLegacy,
}: WelcomeProps) {
  const copy = useOnboardingCopy();
  const legacyCopy = useLegacyImportCopy();
  const legacyRecords = useLegacyWalletRecords();
  const offerLegacy = Boolean(onLegacy && legacyRecords?.length);
  const desktop = useInterface() === 'desktop';
  const [page, setPage] = useState(0);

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
      {copy.unavailable} — {copy.embeddedUnconfigured}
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
            {copy.walletNotConnected}
          </Notice>
        ) : undefined
      }
      pinned={
        <ButtonPair vertical>
          {deviceOptions}
          {offerLegacy && (
            <Button variant="secondary" size="block" disabled={busy} onClick={onLegacy}>
              {legacyCopy.offer}
            </Button>
          )}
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
        <div className="-mx-4 flex min-h-0 flex-1 flex-col">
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
                  aria-roledescription={copy.slide}
                  aria-label={copy.page(index + 1, PAGE_COUNT)}
                  className="flex h-full flex-col"
                >
                  <div className="flex min-h-0 flex-1 items-center justify-center pb-6">
                    <div className="h-full max-h-[272px] w-full px-4 py-4">
                      <OnboardingArt index={index as 0 | 1 | 2} />
                    </div>
                  </div>
                  <div className="shrink-0 px-4 text-center">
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
            style={{ paddingBottom: 'calc(var(--onboarding-pinned-height, 0px) + var(--space-6))' }}
          >
            <DotPager count={PAGE_COUNT} active={Math.min(page, PAGE_COUNT - 1)} />
          </div>
        </div>
      )}
    </OnboardingFrame>
  );
}
