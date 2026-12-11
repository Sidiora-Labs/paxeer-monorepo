import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

// Labels, header cells, section titles and figure captions are sentence case. The only text drawn
// in capitals is text that is capitals by nature: a ticker, initials in an avatar, a short status tag.
const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Directories whose labels are swept separately; this check leaves them out. */
const EXCLUDED = [
  'ui/primitives/',
  'widgets/home/',
  'page-modules/home/',
  'widgets/leaderboard/',
  'page-modules/leaderboard/',
  'widgets/live/',
  'page-modules/live/',
  'widgets/profile/',
  'widgets/coin/',
  'widgets/explore/',
  'shell/',
  'widgets/create/',
  // The bounties screen keeps its small uppercase captions, as the visual reference's does.
  'widgets/bounties/',
  'page-modules/bounties/',
];

/**
 * The remaining uses of the `uppercase` utility, each with its reason. A use is named by its file
 * and a piece of its line; every entry must still match a use, so a stale entry fails too.
 */
const ALLOWED: ReadonlyArray<{ file: string; line: string; reason: 'ticker' | 'initials' | 'status tag' }> = [];

const UPPERCASE = /(^|[\s"'`:])uppercase(?=[\s"'`]|$)/;
const LABEL_TRACKING = /tracking-\[var\(--sl-tracking-label\)\]|tracking-wider\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return [];
    return [path];
  });
}

function scannedFiles() {
  return sourceFiles(srcDir)
    .map(path => ({ path, file: relative(srcDir, path).split('\\').join('/') }))
    .filter(({ file }) => !EXCLUDED.some(prefix => file.startsWith(prefix)));
}

function noShoutedLabelsOutsideTheExclusions() {
  const files = scannedFiles();
  expect(files.length).toBeGreaterThan(100);
  const shouted: string[] = [];
  const tracked: string[] = [];
  const used = new Set<(typeof ALLOWED)[number]>();
  for (const { path, file } of files) {
    readFileSync(path, 'utf8').split('\n').forEach((text, index) => {
      const where = `${file}:${index + 1}`;
      if (LABEL_TRACKING.test(text)) tracked.push(where);
      if (!UPPERCASE.test(text)) return;
      const allowed = ALLOWED.find(entry => entry.file === file && text.includes(entry.line));
      if (allowed) used.add(allowed);
      else shouted.push(where);
    });
  }
  expect(shouted, 'uppercase labels outside the allowed list').toEqual([]);
  expect(tracked, 'tracked label letter spacing').toEqual([]);
  expect(ALLOWED.filter(entry => !used.has(entry)), 'allowed entries that no longer match a use').toEqual([]);
}

test('noShoutedLabelsOutsideTheExclusions', noShoutedLabelsOutsideTheExclusions);
