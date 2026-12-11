import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SearchCoinRow } from './search-coin-row';

/** Text a reader sees: markup with every tag (and so every attribute) removed. */
function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const pool = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';

function r020SearchRowLabelsMarketCapAndChangePeriod() {
  const text = visibleText(renderToStaticMarkup(
    <SearchCoinRow id="s" active={false} name="Test" symbol="TEST" logo={null} mcapRaw="10000000000" change24h={0} address={pool} kind="pool" onSelect={() => {}} />,
  ));
  // The dollar figure is named as the market cap and the change as the 24-hour one, in the explore table's words.
  expect(text).toMatch(/MCAP \$10(\.0+)?K/i);
  expect(text).toMatch(/24H [+\u2212-]?\d+(\.\d+)?%/);
  // Without a change only the market cap label shows.
  const bare = visibleText(renderToStaticMarkup(
    <SearchCoinRow id="s" active={false} name="Test" symbol="TEST" logo={null} mcapRaw="10000000000" address={pool} kind="pool" onSelect={() => {}} />,
  ));
  expect(bare).toMatch(/MCAP \$10/i);
  expect(bare).not.toContain('24H');
}

describe('search coin row', () => {
  it(r020SearchRowLabelsMarketCapAndChangePeriod.name, r020SearchRowLabelsMarketCapAndChangePeriod);
});
