import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

// A row of tabs, chips, pills, links or figures that does not fit scrolls sideways with no scrollbar in
// any engine (`scrollbar-none`, on the same line as its `overflow-x-auto`), keeping touch, wheel and
// keyboard scrolling. Tables, charts and the board of panels keep their scrollbars: a reader needs to
// see that a wide grid of data goes on.
const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The sideways scrollers that keep their bar, each with its reason. Every entry must still name a
 * file with an `overflow-x-auto`, so a stale entry fails too.
 */
const KEPT: ReadonlyArray<{ file: string; reason: 'table' | 'chart data table' | 'board of panels' }> = [
  { file: 'widgets/coin/holders-table.tsx', reason: 'table' },
  { file: 'widgets/explore/explore-table.tsx', reason: 'table' },
  { file: 'widgets/holder-rewards/holder-rewards-table.tsx', reason: 'table' },
  { file: 'widgets/home/dashboard-board.tsx', reason: 'board of panels' },
  { file: 'widgets/leaderboard/ranking-table.tsx', reason: 'table' },
  { file: 'widgets/profile/activity-tab.tsx', reason: 'table' },
  { file: 'widgets/profile/net-worth-chart.tsx', reason: 'chart data table' },
  { file: 'widgets/terminal/activity-tabs/orders-panel.tsx', reason: 'table' },
  { file: 'widgets/terminal/activity-tabs/positions-panel.tsx', reason: 'table' },
  { file: 'widgets/terminal/activity-tabs/trades-panel.tsx', reason: 'table' },
  { file: 'widgets/trading/tv-chart.tsx', reason: 'chart data table' },
];

const SIDEWAYS = /(^|[\s"'`:])overflow-x-auto(?=[\s"'`]|$)/;
const NO_BAR = /(^|[\s"'`])scrollbar-none(?=[\s"'`]|$)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return [];
    return [path];
  });
}

function scrollers() {
  return sourceFiles(srcDir).flatMap(path => {
    const file = relative(srcDir, path).split('\\').join('/');
    return readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((text, index) => (SIDEWAYS.test(text) ? [{ file, line: index + 1, text }] : []));
  });
}

test('rowsOfTabsAndChipsShowNoScrollbar', () => {
  const found = scrollers();
  expect(found.length).toBeGreaterThan(0);

  const kept = new Set(KEPT.map(entry => entry.file));
  const withBar = found
    .filter(({ file }) => !kept.has(file))
    .filter(({ text }) => !NO_BAR.test(text))
    .map(({ file, line, text }) => `${file}:${line}: ${text.trim().slice(0, 160)}`);
  expect(withBar, 'rows that scroll sideways and still show a scrollbar').toEqual([]);

  const stale = KEPT.filter(entry => !found.some(({ file }) => file === entry.file)).map(entry => entry.file);
  expect(stale, 'kept entries with no sideways scroller left').toEqual([]);
});
