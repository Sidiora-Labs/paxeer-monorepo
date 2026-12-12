import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';

const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8'))![1];

vi.mock('@/page-modules/bounties/new', () => ({ default: () => null }));

test('bountyNewHasItsTitle', async () => {
  const route = (await import('./page')) as { metadata?: { title?: unknown } };
  expect(route.metadata?.title).toBe('Create a bounty');
  expect(TEMPLATE.replace('%s', String(route.metadata?.title))).toBe('Create a bounty | Sidiora Launch');
});
