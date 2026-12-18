import { expect, test, vi } from 'vitest';

import generate from './generate';

vi.hoisted(() => {
  vi.stubEnv('NEXT_PUBLIC_NETWORK_NAME', 'Paxeer X Network');
  vi.stubEnv('NEXT_PUBLIC_NETWORK_SHORT_NAME', 'PAX');
  vi.stubEnv('NEXT_PUBLIC_OG_DESCRIPTION', 'Explore %network_title%');
});

test('resolves network details in shared page descriptions', () => {
  expect(generate({ pathname: '/' }).opengraph.description).toBe('Explore Paxeer X Network (PAX) Explorer');
  expect(generate({ pathname: '/stats' }).opengraph.description).toBe('Explore Paxeer X Network (PAX) Explorer');
});

test('an empty search has a complete page title', () => {
  expect(generate({ pathname: '/search-results' }).title).toBe('Paxeer X Network search results');
});
