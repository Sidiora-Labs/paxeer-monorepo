'use client';
import { useState } from 'react';
import { ChevronRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { KeyValueRow } from '@/ui/primitives';
import { formatUsdl } from '@/utils/format';
import { cupModeLabel, cupScoringLabel, ladderTotalRaw, type Cup } from './cups-contract';

export interface CupRulesDisclosureProps {
  cup: Cup;
  className?: string;
}

const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Markdown from the cup record rendered as plain paragraphs; no markup is interpreted. */
export function rulesParagraphs(markdown: string): string[] {
  return markdown.split(/\n{2,}/).map(block => block.replace(/^#+\s*/gm, '').replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
}

/**
 * Rules row at the foot of the competition card: under a hairline, a 44px row
 * with an info icon, the label and a chevron. It expands into the cup's
 * schedule, scoring, eligibility and prize ladder, all read from the record.
 */
export function CupRulesDisclosure({ cup, className }: CupRulesDisclosureProps) {
  const [open, setOpen] = useState(false);
  const paragraphs = rulesParagraphs(cup.rulesMarkdown);
  const regionId = `cup-rules-${cup.cupId}`;
  return (
    <div data-cup-part="rules" className={cn('w-full min-w-0 text-left', className)}>
      <div aria-hidden="true" className="h-[var(--sl-edge-width)] bg-surface-3" />
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen(value => !value)}
        className={cn(
          'flex min-h-control-height-lg w-full items-center gap-2 px-4 text-left text-sm font-semibold text-text transition-colors duration-fast hover:bg-surface-2',
          !open && 'rounded-b-[calc(var(--sl-radius-md)-var(--sl-edge-width))]'
        )}
      >
        <Info aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
        <span className="min-w-0 flex-1">Schedule, scoring, eligibility and rules</span>
        <ChevronRight aria-hidden="true" className={cn('size-icon-md shrink-0 text-text-muted transition-transform duration-fast', open && 'rotate-90')} />
      </button>
      <div id={regionId} hidden={!open} className="px-4 pb-4">
        <dl className="flex flex-col">
          <KeyValueRow label="Starts" value={dateTime(cup.startsAt)} />
          <KeyValueRow label="Ends" value={dateTime(cup.endsAt)} />
          <KeyValueRow label="Format" value={cupModeLabel[cup.mode]} />
          <KeyValueRow label="Scoring" value={cupScoringLabel[cup.scoring]} />
          <KeyValueRow label="Prize pool" value={formatUsdl(cup.prizePoolRaw, { fractionDigits: 0 })} />
        </dl>
        {cup.prizeLadder.length > 0 ? (
          <table className="mt-3 w-full text-sm">
            <caption className="mb-1 text-left text-base font-semibold text-text">Prize ladder</caption>
            <thead>
              <tr className="sl-hairline text-left text-xs text-text-muted">
                <th scope="col" className="h-8 px-2 font-normal">Rank</th>
                <th scope="col" className="h-8 px-2 text-right font-normal">Prize</th>
              </tr>
            </thead>
            <tbody>
              {[...cup.prizeLadder].sort((a, b) => a.rank - b.rank).map(tier => (
                <tr key={tier.rank}>
                  <th scope="row" className="h-9 px-2 text-left font-semibold text-text-muted">#{tier.rank}</th>
                  <td className="h-9 px-2 text-right font-semibold tabular-nums text-text" data-numeric>{formatUsdl(tier.amountRaw, { fractionDigits: 0 })}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="h-9 px-2 text-left font-semibold text-text-muted">Total</th>
                <td className="h-9 px-2 text-right font-semibold tabular-nums text-text" data-numeric>{formatUsdl(ladderTotalRaw(cup).toString(), { fractionDigits: 0 })}</td>
              </tr>
            </tbody>
          </table>
        ) : null}
        {paragraphs.length > 0 ? (
          <div className="mt-3 flex flex-col gap-2 text-sm text-text-muted">
            {paragraphs.map((text, index) => <p key={index}>{text}</p>)}
          </div>
        ) : (
          <p className="mt-3 text-sm text-text-faint">No rules posted for this cup yet</p>
        )}
      </div>
    </div>
  );
}
