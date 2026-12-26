import React from 'react';

import { test, expect } from 'playwright/lib';

import SearchBarInput from './SearchBarInput';

const props = {
  onChange: () => {},
  onSubmit: () => {},
  onClear: () => {},
  value: 'duck duck',
};

test('input on regular page +@mobile +@dark-mode', async({ render, page }) => {
  await render(<SearchBarInput { ...props } compact/>);
  const input = page.locator('input[name=q]');
  await expect(input).toHaveScreenshot();
});

test('input on home page +@mobile +@dark-mode', async({ render, page }) => {
  await render(<SearchBarInput { ...props } isHeroBanner/>);
  const input = page.locator('input[name=q]');
  await expect(input).toHaveScreenshot();
});
