// @vitest-environment jsdom

import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, it } from 'vitest';

import IframeBanner from './IframeBanner';

it('sandboxes the local marketplace promotion', () => {
  const contentUrl = '/explorer/assets/configs/marketplace_banner_content.html';
  const { container } = render(<IframeBanner contentUrl={ contentUrl } linkUrl="/"/>);
  const frame = container.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-popups allow-popups-to-escape-sandbox');
  expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(frame.getAttribute('allow')).toBe('');
  expect(frame.getAttribute('loading')).toBe('lazy');
  expect(frame.getAttribute('src')).toBe(contentUrl);
});
