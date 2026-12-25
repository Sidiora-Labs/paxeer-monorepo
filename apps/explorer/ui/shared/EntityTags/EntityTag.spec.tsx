// @vitest-environment jsdom

import React from 'react';

import type { EntityTag as EntityTagData } from './types';

import * as mixpanel from 'lib/mixpanel/index';
import { Provider } from 'toolkit/chakra/provider';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from 'vitest/lib';

import EntityTag from './EntityTag';

const createMediaQueryList = (query: string): MediaQueryList => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => undefined,
  removeListener: () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  dispatchEvent: () => false,
});

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: createMediaQueryList });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const tag = (tagType: EntityTagData['tagType'], meta?: EntityTagData['meta']): EntityTagData => ({
  slug: 'example',
  name: 'Example',
  tagType,
  ordinal: 1,
  meta,
});

const renderTag = (data: EntityTagData) => render(<Provider><EntityTag data={ data }/></Provider>);

describe('EntityTag links', () => {
  it('renders an unlinked generic tag without href or click telemetry', () => {
    const logEvent = vi.spyOn(mixpanel, 'logEvent').mockImplementation(() => undefined);
    const { getByText } = renderTag(tag('generic'));
    const element = getByText('Example');
    expect(element.closest('[href], [tabindex="0"], button')).toBeNull();
    fireEvent.click(element);
    expect(logEvent).not.toHaveBeenCalled();
  });

  it('renders a tag URL tag with its href', () => {
    const { container } = renderTag(tag('protocol', { tagUrl: 'https://sidioralabs.com' }));
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://sidioralabs.com');
  });
});
