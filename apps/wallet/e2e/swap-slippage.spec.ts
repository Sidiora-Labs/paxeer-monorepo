import { errors, expect, test } from '@playwright/test';
import { EMAIL_CODE, enterCode, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

test('custom swap slippage accepts up to 49.99 percent with a high-slippage warning', async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
    const path = url.pathname.replace(/^\/wallet(?=\/)/, '');
    if (!local || (path.startsWith('/api/') && !path.startsWith('/api/wallet/'))) {
      return route.abort();
    }
    return route.continue();
  });
  await openSignIn(page);
  await requestCode(page);
  const pinPrompt = page.getByRole('heading', {
    name: 'Protect this device with a PIN',
    exact: true,
  });
  page.setDefaultTimeout(2000);
  try {
    await enterCode(page, EMAIL_CODE);
  } catch (error) {
    // Completing the code can sign in before the explicit verification click.
    if (!(error instanceof errors.TimeoutError) || !(await pinPrompt.isVisible())) throw error;
  } finally {
    page.setDefaultTimeout(test.info().project.use.actionTimeout ?? 0);
  }
  await expect(pinPrompt).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  const announcement = page.getByRole('dialog', { name: "What's New", exact: true });
  await expect(announcement).toBeVisible();
  await announcement.getByRole('button', { name: 'Get Started', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('button', { name: 'Swap', exact: true })
    .click();
  await page.getByRole('button', { name: 'Slippage 1.50%', exact: true }).click();

  const sheet = page.getByRole('dialog').filter({
    has: page.getByRole('textbox', { name: 'Custom slippage percent' }),
  });
  const custom = sheet.getByRole('textbox', { name: 'Custom slippage percent' });
  const confirm = sheet.getByRole('button', { name: 'Confirm', exact: true });
  const warning = (percent: string) =>
    sheet.getByRole('alert').filter({
      hasText: `High slippage (${percent}%) may result in unfavorable swap rates or front-running.`,
    });

  await custom.fill('10');
  await expect(warning('10.00')).toBeVisible();
  await expect(warning('10.00')).toHaveAttribute('data-tone', 'error');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  const slippage = page.getByRole('button', { name: 'Slippage 10.00%', exact: true });
  await expect(slippage).toBeVisible();
  await slippage.click();

  await custom.fill('49.99');
  await expect(warning('49.99')).toBeVisible();
  await expect(warning('49.99')).toHaveAttribute('data-tone', 'error');
  await expect(confirm).toBeEnabled();

  await custom.fill('50');
  await expect(sheet.getByRole('alert')).toHaveText('Enter 0.01% to 49.99%');
  await expect(confirm).toBeDisabled();

  await custom.fill('5');
  await expect(sheet.getByRole('note')).toHaveText('High tolerance: you may get a worse price.');
  await expect(sheet.getByRole('note')).toHaveAttribute('data-tone', 'warning');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
  await expect(confirm).toBeEnabled();
});
