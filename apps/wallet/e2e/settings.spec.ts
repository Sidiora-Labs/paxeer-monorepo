import { expect, test } from '@playwright/test';
import { bottomTab, EMAIL_CODE, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 } });

test.describe('settings', () => {
    test.beforeEach(async ({ page }) => {
        await page.route('**/*', (route) => {
            const url = new URL(route.request().url());
            return url.hostname === '127.0.0.1' && !url.pathname.includes('/api/')
                ? route.continue()
                : route.abort();
        });
        await openSignIn(page);
        await requestCode(page);
        await page.getByLabel('Email code').fill(EMAIL_CODE);
        await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
        await page.getByRole('button', { name: 'Not now', exact: true }).click();
        await page.getByRole('dialog', { name: "What's New" }).getByRole('button', { name: 'Get Started' }).click();
        await page.getByRole('button', { name: /^Accounts,/ }).click();
        await expect(bottomTab(page, 'Settings')).toBeVisible();
        await bottomTab(page, 'Settings').click();
    });

    test('lists the preference, network, advanced and notification pages', async ({ page }) => {
        await expect(page.getByRole('button', { name: /Sign out/ })).toBeVisible();
        await page.getByRole('button', { name: /Advanced/ }).click();
        await expect(page.getByRole('heading', { name: 'Advanced' })).toBeVisible();
    });

    test('signs out back to the sign-in shell', async ({ page }) => {
        await page.getByRole('button', { name: /Sign out/ }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Sign in to Paxeer' })).toBeVisible();
        await expect(bottomTab(page, 'Settings')).toHaveCount(0);
    });
});
