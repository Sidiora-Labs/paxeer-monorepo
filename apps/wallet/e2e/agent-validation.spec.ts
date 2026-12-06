import { errors, expect, test } from '@playwright/test';
import { signIn } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

test('agent create and claim explain invalid input before submission', async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (/\/api\//.test(url.pathname)) return route.abort();
    return url.hostname === '127.0.0.1' || url.hostname === 'localhost'
      ? route.continue()
      : route.abort();
  });
  page.setDefaultTimeout(15_000);
  try {
    await signIn(page);
  } catch (error) {
    // Six-digit codes submit automatically, so the shared helper's Verify click can outlive it.
    if (!(error instanceof errors.TimeoutError) || !error.message.includes("name: 'Verify code'"))
      throw error;
    await expect(
      page.getByRole('heading', { name: 'Protect this device with a PIN', exact: true })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Not now', exact: true }).click();
    await page
      .getByRole('dialog', { name: "What's New" })
      .getByRole('button', { name: 'Get Started', exact: true })
      .click();
    await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
  }
  page.setDefaultTimeout(30_000);
  await page.getByRole('button', { name: /^Accounts,/ }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Agent wallets', exact: true }).click();
  const screen = page.getByRole('region', { name: 'Agent wallets', exact: true });
  await screen.getByRole('button', { name: 'Create agent', exact: true }).click();
  const name = screen.getByLabel('Agent name', { exact: true });
  const create = screen.locator('button[type="submit"]').filter({ hasText: 'Create agent' });
  await expect(create).toBeDisabled();
  await expect(screen.getByRole('alert')).toHaveCount(0);
  await name.fill('   ');
  await expect(create).toBeDisabled();
  await expect(screen.getByRole('alert')).toHaveText(
    'Use 1 to 128 letters (A-Z, a-z), digits, hyphens or underscores.'
  );
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAttribute(
    'aria-describedby',
    (await screen.getByRole('alert').getAttribute('id')) as string
  );
  await name.fill('agent_1');
  await expect(create).toBeEnabled();
  await expect(screen.getByRole('alert')).toHaveCount(0);

  await screen.getByRole('button', { name: 'Back', exact: true }).click();
  await screen.getByRole('button', { name: 'Claim agent', exact: true }).click();
  const code = screen.getByLabel('Claim code', { exact: true });
  const claim = screen.locator('button[type="submit"]').filter({ hasText: 'Claim agent' });
  await code.fill('not-a-code');
  await expect(claim).toBeDisabled();
  await expect(screen.getByRole('alert')).toHaveText('This is not a valid claim code.');
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveAttribute(
    'aria-describedby',
    (await screen.getByRole('alert').getAttribute('id')) as string
  );
  await code.clear();
  await expect(screen.getByRole('alert')).toHaveCount(0);
  await expect(claim).toBeDisabled();
  await expect(code).not.toHaveAttribute('aria-invalid');
  await expect(code).not.toHaveAttribute('aria-describedby');
});
