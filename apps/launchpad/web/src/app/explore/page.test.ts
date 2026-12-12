import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { presets } from '@/widgets/explore/preset-tabs';

const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../layout.tsx', import.meta.url), 'utf8'))![1];

vi.mock('@/page-modules/explore', () => ({ default: () => null }));

type Route = { generateMetadata?: (props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) => Promise<{ title?: unknown }> };

async function titleFor(searchParams: Record<string, string | string[] | undefined>): Promise<string> {
  const route = (await import('./page')) as Route;
  expect(typeof route.generateMetadata).toBe('function');
  const metadata = await route.generateMetadata!({ searchParams: Promise.resolve(searchParams) });
  return TEMPLATE.replace('%s', String(metadata.title));
}

test('exploreTitleFollowsTheChosenTab', async () => {
  // /new lands on the New tab, whose heading is "New coins".
  expect(await titleFor({ preset: 'new' })).toBe('New coins | Sidiora Launch');
  expect(await titleFor({ preset: ['new', 'movers'] })).toBe('New coins | Sidiora Launch');
  // No tab, or one that does not exist, keeps the screen's own title.
  expect(await titleFor({})).toBe('Explore coins | Sidiora Launch');
  expect(await titleFor({ preset: 'nothing-like-this' })).toBe('Explore coins | Sidiora Launch');
  expect(await titleFor({ preset: '' })).toBe('Explore coins | Sidiora Launch');
  // Every named tab reads as its heading on the screen ("<label> coins").
  for (const preset of presets) {
    expect(await titleFor({ preset: preset.id })).toBe(`${preset.label} coins | Sidiora Launch`);
  }
});
