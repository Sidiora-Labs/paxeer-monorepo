import { assertControlEdges } from '@/core/app-foundation/control-edges.test-support';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isRawErrorText, plainCopy } from '@/core/user-facing-error';
import { rewardProgramView, rewardPrograms } from './reward-disclosure';
import { RewardAmountsTable, RewardProgramList } from './rewards-view';

/** Backend jargon the rewards disclosure used to print as body text. */
const JARGON = /FeesRouter|IF_[A-Z_]+|\/v2\/|authority|settlement|ledger|nftId|USDL6|chain125|qualified|Blocker|Entitlement API|wallet lane/;
const BORDER = /\b(border(?!-0\b|-none\b)(-[a-z0-9/\[\]-]+)?|divide-[a-z]|ring-(?!offset)[a-z0-9]|outline-(?!none|focus|2|offset)[a-z]+)\b/;

function bodyText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
}

describe('reward program disclosure', () => {
  it('routes the status through userFacingMessage and keeps backend detail out of production', () => {
    for (const program of rewardPrograms) {
      const view = rewardProgramView(program, 'production');
      expect(view.status).toBe(program.type === 'referral' ? 'Check payouts in your profile' : plainCopy.notAvailable);
      expect(view.technical).toBeNull();
      for (const text of [view.title, view.summary, view.status]) {
        expect(isRawErrorText(text)).toBe(false);
        expect(text).not.toMatch(JARGON);
      }
    }
  });

  it('never exposes the technical detail, whatever the environment name', () => {
    const cup = rewardPrograms.find(program => program.type === 'cup')!;
    expect(rewardProgramView(cup, 'development').technical).toBeNull();
    expect(rewardProgramView(cup, 'production').technical).toBeNull();
  });

  it('renders exact reward amounts as a right-aligned figure over a muted line', () => {
    const markup = renderToString(<RewardAmountsTable claimable="12345678901234567890" claimed="42" />);
    expect(markup).toContain('<table');
    expect(markup).toContain('text-right');
    expect(markup).toContain('Reward amounts in the coin&#x27;s smallest unit');
    expect(markup).toContain('>Claimable</th>');
    expect(markup).toContain('>Claimed</th>');
    expect(markup).toContain('>12345678901234567890</td>');
    expect(markup).toContain('>42</td>');
    expect(markup).toContain('<thead class="sr-only">');
    expect(markup).not.toContain('uppercase');
    expect(markup).not.toContain('sl-hairline');
    expect(markup.match(/tabular-nums/g)).toHaveLength(2);
    expect(assertControlEdges(markup)).not.toMatch(BORDER);
  });

  it('renders the real list with plain body text, no technical attribute and no border strokes', () => {
    const production = renderToString(<RewardProgramList env="production" />);
    expect(bodyText(production)).not.toMatch(JARGON);
    expect(production).not.toContain('data-technical');
    expect(bodyText(production)).toContain('Creator fees');
    expect(bodyText(production)).toContain(plainCopy.notAvailable);
    expect(assertControlEdges(production)).not.toMatch(BORDER);

    const development = renderToString(<RewardProgramList env="development" />);
    expect(bodyText(development)).not.toMatch(JARGON);
    expect(development).not.toContain('data-technical');
  });
});
