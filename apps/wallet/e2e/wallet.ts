import { expect, type Page } from '@playwright/test';
import { EMAIL, EMAIL_CODE, fixtureBody } from '../src/wallet/test/gateway';

export { EMAIL, EMAIL_CODE };

export function walletAddress(): string {
  const body = fixtureBody('default', 'GET', '/v1/wallet/me') as { wallet: { address: string } };
  return body.wallet.address;
}

export async function openSignIn(page: Page): Promise<void> {
  await page.goto('/wallet/');
  await expect(page.getByRole('heading', { name: 'Paxeer Wallet' })).toBeVisible();
  const embedded = page.getByRole('button', { name: /Sign in with email or social/ });
  await expect(embedded).toBeEnabled();
  await embedded.click();
  await expect(page.getByRole('heading', { name: 'Sign in to Paxeer' })).toBeVisible();
}

export async function requestCode(page: Page, email: string = EMAIL): Promise<void> {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox', exact: true })).toBeVisible();
}

export async function enterCode(page: Page, code: string): Promise<void> {
  const verified = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/auth/v1/verify' &&
      response.request().method() === 'POST'
  );
  await page.getByLabel('Email code').fill(code);
  // The default six-digit code submits as soon as the last digit is entered.
  if (code.length !== 6) await page.getByRole('button', { name: 'Verify code' }).click();
  await verified;
}

export function bottomTab(page: Page, label: string) {
  return page.getByRole('button', { name: label, exact: true });
}

export async function signIn(page: Page): Promise<void> {
  await openSignIn(page);
  await requestCode(page);
  await enterCode(page, EMAIL_CODE);
  await expect(
    page.getByRole('heading', { name: 'Protect this device with a PIN', exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  const announcement = page.getByRole('dialog', { name: "What's New", exact: true });
  await expect(announcement).toBeVisible();
  await announcement.getByRole('button', { name: 'Get Started', exact: true }).click();
  await expect(announcement).toHaveCount(0);
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-interface', /^(phone|desktop)$/);
  if ((await root.getAttribute('data-interface')) === 'phone') {
    await expect(bottomTab(page, 'Settings')).toBeVisible();
  } else {
    const wallet = page.locator('[data-page-links]').getByRole('link', {
      name: 'Wallet',
      exact: true,
    });
    await expect(wallet).toBeVisible();
    await expect(wallet).toHaveAttribute('aria-current', 'page');
  }
}
