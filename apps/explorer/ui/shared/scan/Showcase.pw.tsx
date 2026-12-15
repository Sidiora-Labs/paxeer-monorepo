import { expect, test } from '@playwright/experimental-ct-react';
import type { Page } from '@playwright/test';
import { env } from 'node:process';
import React from 'react';

import Showcase from './Showcase';

async function checkActions(page: Page, width: number) {
  if (width === 390) {
    await expect(page.getByRole('button', { name: 'First' }).first()).toBeHidden();
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('button', { name: 'Advanced filter' })).toBeVisible();
    await page.keyboard.press('Escape');
    const body = page.locator('[data-body]');
    const first = body.locator('tbody td').first();
    const left = (await first.boundingBox())?.x;
    await body.evaluate(element => element.scrollLeft = 260);
    expect(await body.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    expect((await first.boundingBox())?.x).toBe(left);
  }
}

const frameDirectory = env.LPW_OUT ? `${ env.LPW_OUT }/frames` : undefined;

for (const width of [ 1440, 390 ]) {
  for (const mode of [ 'light', 'dark' ] as const) {
    test(`shared parts at ${ width } in ${ mode } mode`, async({ page, mount }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (![ 'localhost', '127.0.0.1', '[::1]' ].includes(url.hostname)) {
          return route.abort();
        }
        if (url.pathname.endsWith('/icons/sprite.svg')) {
          return route.fulfill({ path: 'public/icons/sprite.svg', contentType: 'image/svg+xml' });
        }
        return route.continue();
      });
      await mount(<Showcase mode={ mode }/>);
      await expect(page.locator('html')).toHaveClass(new RegExp(mode));
      await page.evaluate(() => document.fonts.ready);
      await expect(page.getByText('There are no matching entries')).toBeVisible();
      await expect(page.getByRole('tab').first()).toHaveCSS('height', '30px');
      await expect(page.locator('[data-header]')).toHaveCSS('min-height', '62px');
      await expect(page.getByRole('textbox')).toHaveCSS('height', '38px');
      await expect(page.getByRole('button', { name: 'Settings' })).toHaveCSS('height', '38px');
      await expect(page.locator('thead tr')).toHaveCSS('height', '46px');
      await expect(page.locator('tbody tr').first()).toHaveCSS('height', '48px');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      const path = frameDirectory?.concat(`/showcase.${ width }.${ mode }.png`);
      await page.screenshot({ path, fullPage: true });
      await checkActions(page, width);
      await page.getByRole('button', { name: 'Next page' }).first().click();
      await expect(page.locator('[data-control=page]').last()).toContainText('2 of 400');
      await page.getByRole('button', { name: '+ Click to show more' }).click();
      await expect(page.getByText('Nonce:')).toBeVisible();
    });
  }
}
