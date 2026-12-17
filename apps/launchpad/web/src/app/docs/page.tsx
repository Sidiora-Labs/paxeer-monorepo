import type { Metadata } from 'next';
import Link from 'next/link';
import { Copyright, EyeOff, FileText, ShieldCheck, Stamp, type LucideIcon } from 'lucide-react';
import { DOC_LINKS } from './doc-links';
import type { DocHref } from './doc-article';

export const metadata: Metadata = { title: 'Documentation' };

const DOC_ICONS: Record<DocHref, LucideIcon> = {
  '/docs/terms': FileText,
  '/docs/privacy': ShieldCheck,
  '/docs/trademark-guidelines': Stamp,
  '/docs/dmca': Copyright,
  '/docs/do-not-sell': EyeOff,
};

/** /docs index: the section's heading row and what it holds, then its documents as rows with an icon tile. */
export default function DocsIndexPage() {
  return (
    <article>
      <div data-docs-heading-row="" className="sl-hairline pb-3">
        <h1 className="text-base font-semibold text-text">Documentation</h1>
      </div>
      <p data-docs-intro="" className="mt-5 text-base text-text">incipio is a place to create and trade coins on the Paxeer network.</p>
      <div className="mt-5 space-y-5 text-sm leading-relaxed text-text-muted">
        <section>
          <h2 className="mb-2 text-base font-semibold text-text">How prices move</h2>
          <p>A new coin starts on a bonding curve. This is a rule that sets the price as people trade. Buying raises the price for the next buyer. Selling lowers it. The price can change before your trade goes through.</p>
        </section>
        <section>
          <h2 className="mb-2 text-base font-semibold text-text">Start in three steps</h2>
          <ol className="list-decimal space-y-2 pl-5">
            <li>Choose Sign in. Use Paxeer Wallet with your email or connect a browser wallet.</li>
            <li>Open Deposit to copy your address or scan the code. Send USDL for trading and PAX for network fees on Paxeer.</li>
            <li>Open a coin, choose Buy and enter a USDL amount. Check the price and fees before you confirm. To launch your own coin, choose Create instead.</li>
          </ol>
        </section>
        <section>
          <h2 className="mb-2 text-base font-semibold text-text">Fees</h2>
          <p>The trade price includes the trading fee. Creating a coin costs 1 USDL plus any first buy you choose. Network fees are paid separately in PAX.</p>
        </section>
      </div>

      <section data-docs-group="" aria-labelledby="docs-group-terms" className="mt-10">
        <div data-docs-heading-row="" className="sl-hairline pb-3">
          <h2 id="docs-group-terms" className="text-base font-semibold text-text">Terms and policies</h2>
        </div>
        <ul className="mt-4 flex flex-col gap-1">
          {DOC_LINKS.map(({ label, href, summary }) => {
            const Icon = DOC_ICONS[href];
            return (
              <li key={href}>
                <Link
                  prefetch={false}
                  href={href}
                  className="-mx-3 flex items-center gap-3 rounded-sm px-3 py-2 transition-colors duration-fast hover:bg-surface-2"
                >
                  <span
                    data-docs-tile=""
                    aria-hidden="true"
                    className="sl-docs-tile flex size-control-height-sm shrink-0 items-center justify-center text-text-muted"
                  >
                    <Icon className="size-icon-sm" strokeWidth={1.75} />
                  </span>
                  <span data-docs-row-text="" className="flex min-w-0 flex-col">
                    <span className="text-base font-semibold text-text">{label}</span>
                    <span className="mt-0.5 text-sm text-text-muted">{summary}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </article>
  );
}
