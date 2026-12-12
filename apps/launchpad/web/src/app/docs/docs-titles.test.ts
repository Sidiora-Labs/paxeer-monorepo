import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type { Metadata } from 'next';

const here = dirname(fileURLToPath(import.meta.url));

/** The title template of the root layout: `%s | <product>`. */
function titleTemplate(): string {
  const layout = readFileSync(join(here, '../layout.tsx'), 'utf8');
  const match = layout.match(/template:\s*'([^']+)'/);
  if (!match) throw new Error('the root layout has no title template');
  return match[1];
}

const DOCUMENTS: ReadonlyArray<{ title: string; load: () => Promise<{ metadata: Metadata }> }> = [
  { title: 'Documentation', load: () => import('./page') },
  { title: 'Terms of Service', load: () => import('./terms/page') },
  { title: 'Privacy Policy', load: () => import('./privacy/page') },
  { title: 'DMCA Guidelines', load: () => import('./dmca/page') },
  { title: 'Trademark Guidelines', load: () => import('./trademark-guidelines/page') },
  { title: 'Do Not Sell My Data', load: () => import('./do-not-sell/page') },
];

test('docsTitlesCarryTheBrandOnce', async () => {
  const template = titleTemplate();
  const product = template.replace(/^%s \| /, '');
  expect(template).toBe(`%s | ${product}`);
  const brand = product.split(' ')[0];
  for (const document of DOCUMENTS) {
    const { metadata } = await document.load();
    const tab = template.replace('%s', String(metadata.title));
    // "<Document> | <product>", as the other pages read: the brand once, in the product's name.
    expect(tab).toBe(`${document.title} | ${product}`);
    expect(tab.split(brand).length - 1, tab).toBe(1);
  }
}, 60_000);
