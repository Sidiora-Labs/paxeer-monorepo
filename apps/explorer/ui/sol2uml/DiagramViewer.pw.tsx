import React from 'react';

import { contract } from 'mocks/address/address';
import { verified } from 'mocks/contract/info';
import { test, expect } from 'playwright/lib';

import Sol2UmlDiagram from './Sol2UmlDiagram';

test.beforeEach(async({ mockApiResponse }) => {
  await mockApiResponse('general:contract', { ...verified, name: 'Vault' }, { pathParams: { hash: contract.hash } });
});

for (const [ width, height ] of [ [ 800, 600 ], [ 77457, 6573 ] ]) {
  test(`opens and navigates a ${ width } wide diagram +@mobile +@dark-mode`, async({ page, render }) => {
    const svg = btoa(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${ width }" height="${ height }" viewBox="0 0 ${ width } ${ height }">
        <rect width="100%" height="100%" fill="white"/>
        <text x="50%" y="50%" text-anchor="middle" font-size="14">Vault</text>
      </svg>`,
    );
    await page.route(
      '**/api/v1/solidity:visualize-contracts',
      route => route.fulfill({ json: { svg } }),
    );
    await render(<Sol2UmlDiagram addressHash={ contract.hash }/>);

    const trigger = page.getByRole('button', { name: /UML diagram/ });
    const dialog = page.getByRole('dialog');
    const image = dialog.getByRole('img');
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(image).toHaveAttribute(
      'src',
      `data:image/svg+xml;base64,${ svg }`,
    );
    await expect(dialog.locator('text, canvas')).toHaveCount(0);
    const imageWidth = () => image.evaluate(element => element.clientWidth);
    const fitted = await imageWidth();
    expect(fitted).toBeLessThanOrEqual(page.viewportSize()!.width);
    await dialog.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(imageWidth).toBeGreaterThan(fitted);
    await dialog.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(imageWidth).toBe(fitted);
    await dialog.getByRole('button', { name: '100% natural size' }).click();
    await expect.poll(imageWidth).toBe(width);
    await dialog.getByRole('button', { name: 'Fit diagram' }).click();
    await expect.poll(imageWidth).toBe(fitted);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Space');
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}
