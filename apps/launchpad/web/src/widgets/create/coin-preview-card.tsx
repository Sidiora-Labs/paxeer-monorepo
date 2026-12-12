'use client';

import './create-text.css';
import { displayCoinText } from '@/utils/coin-text';
import { cn } from '@/lib/utils';
import { CoinCard } from '@/ui/primitives';
import { feeStrategyLabel } from './strategy-picker';
import { linkProblem } from './social-links-disclosure';
import type { FeeStrategy } from './use-create-prefill';

export interface CoinPreviewCardProps {
  creator?: string;
  name: string;
  symbol: string;
  description: string;
  image: string | null;
  strategy: FeeStrategy;
  socialLinks: readonly string[];
  className?: string;
  /** `reference` fills the full-size preview card (about 225x290 px) even before anything is typed. */
  frame?: 'fit' | 'reference';
  /** Without its own heading (where a row already names it), the section is labelled for assistive tech. */
  heading?: boolean;
}

/**
 * The description shows in full. The coin does not exist yet, so the card's age (the placeholder after the ticker)
 * and its change (the placeholder at the end of the market cap row) are left out; the footnote explains the market cap.
 */
const previewCardClass = [
  '[&_.line-clamp-2]:line-clamp-none [&_.line-clamp-2]:[overflow-wrap:anywhere]',
  "[&_span.whitespace-nowrap]:hidden [&_[aria-label='No_change_yet']]:hidden",
].join(' ');

function hostLabel(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return link;
  }
}

export function CoinPreviewCard({ creator = 'Your wallet', name, symbol, description, image, strategy, socialLinks, className, frame = 'fit', heading = true }: CoinPreviewCardProps) {
  const reference = frame === 'reference';
  const empty = !name.trim() && !symbol.trim() && !image;
  // A link its field refuses is not shown as a chip.
  const links = socialLinks.filter(link => linkProblem(link) === null);
  return (
    <section data-create-text aria-labelledby={heading ? 'create-preview-title' : undefined} aria-label={heading ? undefined : 'Preview'} className={cn('flex flex-col gap-3', className)}>
      {heading ? <h2 id="create-preview-title" className={cn('text-md text-text', reference ? 'font-bold' : 'font-semibold')}>Preview</h2> : null}
      {empty ? (
        <div data-create-preview-frame={reference ? 'reference' : true} className={cn('flex flex-col items-center justify-center gap-2 bg-surface-1 p-4 text-center', reference ? 'min-h-72 rounded-sm' : 'rounded-lg')}>
          <p className="text-sm text-text-muted">A preview of how your coin will look</p>
        </div>
      ) : (
        <div data-create-preview-frame={reference ? 'reference' : true} className={cn('pointer-events-none flex flex-col gap-3 bg-surface-1 pb-4', reference ? 'min-h-72 overflow-hidden rounded-sm' : 'rounded-lg')} aria-label="Coin card preview">
          <CoinCard
            image={image}
            name={displayCoinText(name, null) || 'Untitled coin'}
            symbol={displayCoinText(symbol, null) || 'TICKER'}
            mcapRaw={null}
            percentChange={null}
            createdAt={null}
            href="/create"
            creator={creator}
            description={description.trim()}
            className={previewCardClass}
            surface="canvas"
            footerStats={[
              { label: 'Rewards to', value: feeStrategyLabel(strategy) },
              { label: 'Paired with', value: 'USDL' },
              { label: 'Rules', value: 'Standard' },
            ]}
          />
          {links.length > 0 ? (
            <ul data-create-preview-links className="flex flex-wrap gap-1.5 px-4">
              {links.map(link => (
                <li key={link} className="inline-flex min-h-badge-height-sm items-center rounded-pill bg-surface-2 px-2 text-xs text-text-muted">{hostLabel(link)}</li>
              ))}
            </ul>
          ) : null}
          <p data-create-preview-note className="px-4 text-2xs text-text-faint">Market cap shows up after the first trade</p>
        </div>
      )}
    </section>
  );
}
