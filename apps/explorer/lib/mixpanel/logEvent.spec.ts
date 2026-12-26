// @vitest-environment jsdom

import { expect, test, vi } from 'vitest';

import logEvent from './logEvent';
import { EventTypes } from './utils';

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('./client', () => ({ 'default': { track, get_property: () => document.referrer } }));

test('search statistics override automatic URLs containing search text', () => {
  window.history.replaceState(null, '', '/search-results?q=unlisted');
  const referrer = vi.spyOn(document, 'referrer', 'get').mockReturnValue(window.location.href);
  try {
    logEvent(EventTypes.SEARCH_QUERY, { 'Source page type': 'Search results' });
    expect(track.mock.calls[0][1]).toEqual({
      'Source page type': 'Search results',
      $current_url: window.location.origin + '/search-results',
      $referrer: window.location.origin + '/search-results',
      $initial_referrer: window.location.origin + '/search-results',
    });
  } finally {
    referrer.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});
