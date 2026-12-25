// @vitest-environment jsdom

import React from 'react';

import type { EntityTag } from './types';

import { ADDRESS_REGISTRY } from 'lib/address/registry';
import { Provider } from 'toolkit/chakra/provider';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest/lib';

import EntityTagIcon from './EntityTagIcon';

const OUTSIDE_ICON = 'https://example.com/icon.png';
const entry = ADDRESS_REGISTRY[0];
const officialEntry = ADDRESS_REGISTRY.find(item => item.kind === 'official')!;
const tag = (name: string): EntityTag => ({ slug: 'tag', name, tagType: 'generic', ordinal: 1, meta: { tagIcon: OUTSIDE_ICON } });

const pictures = (name: string, addressHash: string) => {
  const { container } = render(<Provider><EntityTagIcon data={ tag(name) } addressHash={ addressHash }/></Provider>);
  return [ ...container.querySelectorAll('img') ].map(image => image.getAttribute('src'));
};

// jsdom implements no CSS media queries, and the Chakra provider reads window.matchMedia on mount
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

// the suite runs without vitest globals, so the testing library cannot register its own teardown
afterEach(cleanup);

describe('EntityTagIcon', () => {
  it('draws the registry mark for the exchange tag of a registered address', () => {
    expect(pictures(`${ entry.entity } Exchange`, entry.address.toLowerCase())).toEqual([ entry.logo.mark ]);
  });

  it('draws no outside picture for another tag of a registered address', () => {
    expect(pictures('Partner', entry.address)).toEqual([]);
  });

  it('draws the official registry mark without an outside picture', () => {
    expect(pictures(`${ officialEntry.entity } Official`, officialEntry.address.toLowerCase())).toEqual([ officialEntry.logo.mark ]);
  });

  it('keeps the tag picture of every other address', () => {
    expect(pictures('Partner', '0x0000000000000000000000000000000000000001')).toEqual([ OUTSIDE_ICON ]);
  });
});
