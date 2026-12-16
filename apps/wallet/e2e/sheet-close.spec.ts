import { errors, expect, test } from '@playwright/test';
import { EMAIL_CODE, enterCode, openSignIn, requestCode } from './wallet';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test.describe('phone sheet close controls', () => {
    test.beforeEach(async ({ page }) => {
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
        const pinPrompt = page.getByRole('heading', { name: 'Protect this device with a PIN', exact: true });
        page.setDefaultTimeout(2000);
        try {
            await enterCode(page, EMAIL_CODE);
        } catch (error) {
            // A complete code can sign in before the Verify code button is clicked.
            if (!(error instanceof errors.TimeoutError) || !(await pinPrompt.isVisible())) throw error;
        } finally {
            page.setDefaultTimeout(test.info().project.use.actionTimeout ?? 0);
        }
        await expect(pinPrompt).toBeVisible();
        await page.getByRole('button', { name: 'Not now', exact: true }).click();
        const announcement = page.getByRole('dialog', { name: "What's New", exact: true });
        await expect(announcement).toBeVisible();
        await announcement.getByRole('button', { name: 'Get Started', exact: true }).click();
        const swap = page.getByRole('navigation', { name: 'Main', exact: true })
            .getByRole('button', { name: 'Swap', exact: true });
        await expect(swap).toBeVisible();
        await swap.tap();
        await expect(page.getByRole('button', { name: 'Select receive token', exact: true })).toBeVisible();
    });

    test('closes the receive token selector with its close button', async ({ page }) => {
        const receive = page.getByRole('button', { name: 'Select receive token', exact: true });
        await receive.tap();
        const chooser = page.getByRole('dialog').filter({
            has: page.getByRole('button', { name: 'Close token selector', exact: true }),
        });
        await expect(chooser).toBeVisible();
        await chooser.getByRole('button', { name: 'Close token selector', exact: true }).click();

        await expect(chooser).toHaveCount(0, { timeout: 2000 });
        await expect(receive).toBeVisible();
        await expect(page.getByRole('button', { name: 'Select pay token', exact: true })).toBeVisible();
    });

    test('closes swap settings without changing slippage', async ({ page }) => {
        const chip = page.getByRole('button', { name: /^Slippage \d+(?:\.\d+)?%$/ });
        await expect(chip).toBeVisible();
        const label = await chip.getAttribute('aria-label');
        expect(label).not.toBeNull();
        await chip.tap();
        const settings = page.getByRole('dialog').filter({
            has: page.getByRole('button', { name: 'Close swap settings', exact: true }),
        });
        await expect(settings).toBeVisible();
        await settings.getByRole('button', { name: 'Close swap settings', exact: true }).click();

        await expect(settings).toHaveCount(0, { timeout: 2000 });
        await expect(chip).toBeVisible();
        await expect(chip).toHaveAttribute('aria-label', label!);
        await expect(page.getByRole('button', { name: 'Select receive token', exact: true })).toBeVisible();
    });
});
