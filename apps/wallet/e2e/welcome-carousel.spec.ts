import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 412, height: 839 }, storageState: { cookies: [], origins: [] } });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname.includes('/api/')) {
      await route.abort();
      return;
    }
    await route.continue();
  });
});

async function expectPage(region: Locator, index: number) {
  await expect
    .poll(() =>
      region.evaluate(
        (element, page) => Math.abs(element.scrollLeft - element.clientWidth * page),
        index
      )
    )
    .toBeLessThanOrEqual(1);
}

async function enterPin(page: Page, pin: string) {
  const field = page.locator('[data-part="pin-field"]');
  await field.focus();
  await field.pressSequentially(pin);
}

test('Introduction pages once by mouse drag and once per arrow press', async ({ page }) => {
  await page.goto('/');
  const region = page.getByRole('region', { name: 'Introduction' });
  await expect(region).toBeVisible();
  const box = await region.boundingBox();
  expect(box).not.toBeNull();
  const y = box!.y + box!.height / 2;
  await page.mouse.move(330, y);
  await page.mouse.down();
  await page.mouse.move(60, y, { steps: 12 });
  await page.mouse.up();
  await expect(region.getByRole('heading', { name: 'Sign in, no seed phrase' })).toBeInViewport({
    ratio: 1,
  });
  await expectPage(region, 1);

  await region.focus();
  await page.keyboard.press('ArrowRight');
  await expect(region.getByRole('heading', { name: 'Or hold your own keys' })).toBeInViewport({
    ratio: 1,
  });
  await expectPage(region, 2);
  await page.keyboard.press('ArrowLeft');
  await expect(region.getByRole('heading', { name: 'Sign in, no seed phrase' })).toBeInViewport({
    ratio: 1,
  });
  await expectPage(region, 1);
});

test('the locked-wallet welcome subtitle stays above the privacy footnote', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Use a recovery phrase or key', exact: true }).click();
  await page.getByRole('button', { name: /Restore a wallet/ }).click();
  const words = 'test test test test test test test test test test test junk'.split(' ');
  for (const [index, word] of words.entries()) {
    await page.getByRole('textbox', { name: `Word ${index + 1}`, exact: true }).fill(word);
  }
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create a PIN', exact: true })).toBeVisible();
  await enterPin(page, '123456');
  await expect(
    page.getByText('Choose a PIN that is not a repeated digit or a sequence.', { exact: true })
  ).toBeVisible();
  await enterPin(page, '593827');
  await expect(page.getByRole('heading', { name: 'Confirm your PIN', exact: true })).toBeVisible();
  await enterPin(page, '593827');
  const open = page.getByRole('button', { name: 'Open wallet', exact: true });
  const skip = page.getByRole('button', { name: 'Not now', exact: true });
  await expect(open.or(skip)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await open.click();
  await page.getByRole('button', { name: "Close What's New", exact: true }).click();
  await page.getByRole('button', { name: /^Accounts,/ }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: /Security/ }).click();
  await page.getByRole('button', { name: 'Lock now', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Use another account', exact: true })
  ).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Use another account', exact: true }).click();
  await page.getByRole('button', { name: 'Use another wallet', exact: true }).click();
  await expect(
    page.getByRole('button', { name: /^Unlock the wallet on this device/ })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Back to locked wallet', exact: true })
  ).toBeVisible();

  const subtitle = page.getByText('Pick how you want to manage your wallet on Paxeer Network.', {
    exact: true,
  });
  const footnote = page.getByText('By continuing you accept the', { exact: false });
  await expect(subtitle).toBeInViewport({ ratio: 1 });
  await expect(footnote).toBeInViewport({ ratio: 1 });
  await expect
    .poll(async () => {
      const sub = await subtitle.boundingBox();
      const foot = await footnote.boundingBox();
      if (!sub || !foot) throw new Error('Welcome text is not visible');
      return sub.y + sub.height - foot.y;
    })
    .toBeLessThanOrEqual(0);
});
