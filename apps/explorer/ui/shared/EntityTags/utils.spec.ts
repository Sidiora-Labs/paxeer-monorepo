import type { EntityTag } from './types';

import { describe, expect, it } from 'vitest';

import { getTagLinkParams } from './utils';

const tag = (tagType: EntityTag['tagType'], meta?: EntityTag['meta']): EntityTag => ({
  slug: 'example',
  name: 'Example',
  tagType,
  ordinal: 1,
  meta,
});

describe('getTagLinkParams', () => {
  it.each([ 'generic', 'protocol' ] as const)('does not link a %s tag without an address link', (tagType) => {
    expect(getTagLinkParams(tag(tagType))).toBeUndefined();
  });

  it('keeps a tag URL link', () => {
    expect(getTagLinkParams(tag('protocol', { tagUrl: 'https://sidioralabs.com' }))).toEqual({
      type: 'external',
      href: 'https://sidioralabs.com',
    });
  });

  it('keeps a Warpcast link', () => {
    expect(getTagLinkParams(tag('generic', { warpcastHandle: 'sidiora' }))).toEqual({
      type: 'external',
      href: 'https://warpcast.com/sidiora',
    });
  });
});
