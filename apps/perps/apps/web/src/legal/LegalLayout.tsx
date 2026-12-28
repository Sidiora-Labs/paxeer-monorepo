import { Attribution, RegionStrip } from "../legal/RegionNotice";
import React, { type CSSProperties } from "react";
import Link from "next/link";
import { ChevronLeftIcon } from "@paxeer-network/ui/icon/chevronLeft";

import { PageMetadata } from "../PageMetadata";
import { CookieBanner } from "./CookieBanner";

interface LegalLayoutProps {
  title: string;
  lastUpdated: string;
  children: React.ReactNode;
}

/**
 * Shared layout for Privacy Policy, Terms of Service, and Cookie Policy pages.
 * Renders a centred prose column with a back-to-home link.
 */
export function LegalLayout({
  title,
  lastUpdated,
  children,
}: LegalLayoutProps) {
  return (
    <>
      <RegionStrip />
      <div className="oui-min-h-full oui-bg-base-10 oui-px-4 oui-py-10 xl:oui-py-16">
        <PageMetadata documentTitle={title} />
        <div className="oui-mx-auto oui-w-full oui-max-w-[calc(theme(maxWidth.xl)+theme(spacing.40))]">
          {/* Back link */}
          <Link
            href="/"
            className="oui-inline-flex oui-items-center oui-gap-1 oui-text-sm oui-text-link hover:oui-underline oui-transition-colors oui-mb-8"
          >
            <ChevronLeftIcon size={16} />
            Back to xTrades
          </Link>

          {/* Masthead */}
          <header className="oui-mb-10 oui-pb-6 oui-border-b oui-border-line-12">
            <p className="oui-text-xs oui-font-semibold oui-uppercase oui-tracking-widest oui-text-base-contrast-54 oui-mb-2">
              <span className="oui-normal-case">xTrades</span> Legal
            </p>
            <h1 className="oui-text-3xl oui-font-semibold oui-text-base-contrast xl:oui-text-5xl xl:oui-font-normal">
              {title}
            </h1>
            <p className="oui-text-sm oui-text-base-contrast-54 oui-mt-2">
              Last updated: {lastUpdated}
            </p>
          </header>

          {/* Prose */}
          <div className="oui-space-y-6 oui-text-base oui-font-normal oui-text-base-contrast-80 [&_h2]:oui-text-xl [&_h2]:oui-font-semibold [&_h2]:oui-text-base-contrast [&_h2]:oui-mt-10 [&_h2]:oui-mb-3 [&_p]:oui-mb-4 [&_ul]:oui-list-disc [&_ul]:oui-pl-6 [&_ul]:oui-space-y-2 [&_a]:oui-text-link [&_a]:oui-underline [&_a]:oui-underline-offset-2 [&_strong]:oui-text-base-contrast [&_strong]:oui-font-semibold">
            {children}
          </div>

          {/* Footer nav */}
          <div className="oui-mt-12 oui-pt-6 oui-border-t oui-border-line-12 oui-flex oui-flex-wrap oui-gap-x-6 oui-gap-y-2 oui-text-sm oui-text-base-contrast-54">
            <Link
              href="/privacy"
              className="hover:oui-text-base-contrast oui-transition-colors"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms"
              className="hover:oui-text-base-contrast oui-transition-colors"
            >
              Terms of Service
            </Link>
            <Link
              href="/cookies"
              className="hover:oui-text-base-contrast oui-transition-colors"
            >
              Cookie Policy
            </Link>
            <Attribution />
          </div>
        </div>
        <CookieBanner />
      </div>
    </>
  );
}
