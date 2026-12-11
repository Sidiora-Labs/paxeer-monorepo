import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('./token-market-layout.tsx', import.meta.url)), 'utf8');
const main = source.slice(source.indexOf('export default function TokenMarketLayout'));

function block(open: RegExp): string {
  const start = open.exec(main);
  expect(start).not.toBeNull();
  const from = start!.index;
  const end = main.indexOf('</aside>', from);
  return main.slice(from, end);
}

describe('coin page side column', () => {
  it('sideCardsDoNotStretch', () => {
    const aside = /<aside aria-label="Trade and coin details" className="([^"]+)"/.exec(main);
    expect(aside).not.toBeNull();
    const tokens = aside![1].split(/\s+/);
    // One card: its sections keep the height of their content.
    expect(tokens.some(token => /(?:^|:)items-(?:stretch|baseline|end|center)$/.test(token))).toBe(false);
    expect(tokens.some(token => /(?:^|:)(?:h-full|grow|flex-1)$/.test(token))).toBe(false);
  });

  it('sideColumnIsOneCardOfSections', () => {
    const aside = /<aside aria-label="Trade and coin details" className="([^"]+)"/.exec(main)![1].split(/\s+/);
    // The aside itself is the one card: one step lighter than the page, a hairline edge, no shadow.
    expect(aside).toEqual(expect.arrayContaining(['coin-side-card', 'bg-surface-1', 'border', 'border-surface-3', 'rounded-lg']));
    expect(aside.some(token => /shadow-(?!none)/.test(token))).toBe(false);
    const body = block(/<aside aria-label="Trade and coin details"/);
    // Order: trade panel, Stats and Audit, Pool information (with the market cap to all-time high bar), then the rest.
    const order = ['{trading}', '<StatsAuditPanel', '<PoolInfoCard', '<McAthCard', '<CreatorCard', '<DescriptionCard', '<CreatorRewardsCard', '<ChainRevenue'];
    const positions = order.map(name => body.indexOf(name));
    for (const position of positions) expect(position).toBeGreaterThanOrEqual(0);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // The separate holders count card and the full wrapping address card leave the side column.
    expect(body).not.toContain('RailHolders');
    expect(body).not.toContain('MetadataViewer');
    expect(main).not.toContain('<RailHolders');
  });

  it('phoneOrderPutsSectionsBeforeTheTabs', () => {
    const aside = /<aside aria-label="Trade and coin details" className="([^"]+)"/.exec(main)![1].split(/\s+/);
    const tabs = /<div className="([^"]+)">\s*\{marketPool \? \(\s*<PremiumErrorBoundary area="Coin tabs"/.exec(main);
    expect(tabs).not.toBeNull();
    // Below lg: header card and chart, then the sections, then the tabs; the fixed trade action sits outside the card.
    expect(aside).toContain('order-1');
    expect(tabs![1].split(/\s+/)).toContain('order-2');
    expect(main.lastIndexOf('<MobileTradeDrawer')).toBeGreaterThan(main.indexOf('</aside>', main.indexOf('aria-label="Trade and coin details"')));
  });

  it('headerAndChartShareOneCard', () => {
    const card = /<div data-coin-chart-card className="([^"]+)">\s*<PremiumErrorBoundary area="Token header">/.exec(main);
    expect(card).not.toBeNull();
    expect(card![1].split(/\s+/)).toEqual(expect.arrayContaining(['bg-surface-1', 'border', 'border-surface-3', 'rounded-lg']));
  });

  it('calloutColumnIsACardFromXl', () => {
    const aside = /<aside aria-label="Hot callouts" className=\{`([^`]+)`\}/.exec(main);
    expect(aside).not.toBeNull();
    const column = /const calloutColumnClass = '([^']+)'/.exec(source)![1];
    expect([...aside![1].split(/\s+/), ...column.split(/\s+/)]).toEqual(expect.arrayContaining(['hidden', 'xl:flex', 'bg-surface-1', 'border', 'border-surface-3', 'rounded-lg']));
  });
});
