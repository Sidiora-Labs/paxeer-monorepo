import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { EXPLORER_BASE, explorerAddressUrl, explorerBlockUrl, explorerTokenUrl, explorerTransactionUrl } from './explorer';

it('preserves the mount point and hex case for each page kind', () => {
  const address = '0x' + 'aB'.repeat(20);
  const hash = '0x' + 'Cd'.repeat(32);
  expect(EXPLORER_BASE).toBe('https://paxscan.io/explorer');
  expect(explorerAddressUrl(address)).toBe(EXPLORER_BASE + '/address/' + address);
  expect(explorerTokenUrl(address)).toBe(EXPLORER_BASE + '/token/' + address);
  expect(explorerTransactionUrl(hash)).toBe(EXPLORER_BASE + '/tx/' + hash);
  expect(explorerBlockUrl(123n)).toBe(EXPLORER_BASE + '/block/123');
  expect(explorerBlockUrl(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  expect(explorerAddressUrl(hash)).toBeNull();
  expect(explorerTokenUrl(address + '?')).toBeNull();
  expect(explorerTransactionUrl(hash + '/..')).toBeNull();
});

it('keeps explorer hosts out of production source outside the link module', () => {
  const violations: string[] = [];
  for (const entry of readdirSync('src', { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = relative('src', join(entry.parentPath, entry.name));
    if (path === join('core', 'explorer.ts') || /\.(test|spec)\.|\btest-fixtures\b/.test(path)) continue;
    if (!/\.(?:[cm]?[jt]sx?|json|html|css|mdx?)$/.test(path)) continue;
    // api.paxscan.io is a separate data service.
    if (/(?<![\w.-])paxscan\.(?:paxeer\.app|io)\b/i.test(readFileSync(join('src', path), 'utf8'))) violations.push(path);
  }
  expect(violations).toEqual([]);
});
