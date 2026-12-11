import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PeriodControl } from './period-control';

/** Text a reader sees: markup with every tag (and so every attribute) removed. */
function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function r021TrophySegmentCarriesVisibleCompetitionLabel() {
  const html = renderToStaticMarkup(<PeriodControl value="1d" onChange={() => {}} />);
  const radios = html.split('role="radio"').slice(1);
  expect(radios).toHaveLength(4);
  // The first segment is named on screen, not only by its trophy icon and accessible name.
  expect(visibleText(`<x ${radios[0]}`)).toMatch(/^Competition\b/);
  expect(visibleText(html)).toBe('Competition 1D 1W 1M');
  expect(radios[0]).toContain('<svg');
}

describe('period control', () => {
  it(r021TrophySegmentCarriesVisibleCompetitionLabel.name, r021TrophySegmentCarriesVisibleCompetitionLabel);
});
