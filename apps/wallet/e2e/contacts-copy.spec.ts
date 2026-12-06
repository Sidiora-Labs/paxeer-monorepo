import { expect, test } from '@playwright/test';
import { signIn } from './wallet';

const ADDRESS = '0x00000000000000000000000000000000000000b1';

test.use({ viewport: { width: 390, height: 844 }, actionTimeout: 15_000 });

test('contacts copy the full address and a duplicate edit returns to the list', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' || /^\/(?:wallet\/)?api\//.test(url.pathname)) {
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await signIn(page);
  const pinPrompt = page.getByRole('heading', { name: 'Protect this device with a PIN', exact: true });
  await page.addLocatorHandler(pinPrompt, async () => {
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
  });
  const whatsNew = page.getByRole('dialog', { name: "What's New", exact: true });
  await page.addLocatorHandler(whatsNew, async () => {
    await whatsNew.getByRole('button', { name: 'Get Started', exact: true }).click();
  });
  await page.goto('./?screen=settings&page=contacts');
  await page.getByRole('button', { name: 'Add contact', exact: true }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Wallet B');
  await page.getByLabel('Wallet address', { exact: true }).fill(ADDRESS);
  await page.getByRole('button', { name: 'Save contact', exact: true }).click();
  await expect(page.getByText('Wallet B added', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Copy address: Wallet B', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(ADDRESS);
  await expect(page.getByText('Address copied', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Edit contact', exact: true })).toBeHidden();

  await page.getByRole('button', { name: 'Add contact', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Wallet C');
  await page.getByLabel('Wallet address', { exact: true }).fill(ADDRESS);
  await page.getByRole('button', { name: 'Save contact', exact: true }).click();
  await expect(page.getByText('Wallet B already uses this address', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Wallet B', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Edit contact', exact: true })).toBeVisible();
  const editor = page.getByRole('dialog', { name: 'Edit contact', exact: true });
  const name = editor.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toHaveValue('Wallet B');
  await name.fill('Wallet B2');
  await expect(name).toHaveValue('Wallet B2');
  await editor.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Wallet B2 updated', { exact: true })).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Search contacts', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit contact: Wallet B2', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'New contact', exact: true })).toBeHidden();
  await expect(page.getByText('Wallet B already uses this address', { exact: true })).toBeHidden();
});
