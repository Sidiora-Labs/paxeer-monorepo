import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test as base, type Page } from '@playwright/test';
import { APP_ENV, GATEWAY_URL } from './environment';
import { bottomTab, EMAIL_CODE, enterCode, requestCode, signIn } from './wallet';

type ProductionApp = { url: string; buildId: string; buildLog: string; startLog: string };

// This regression must exercise the compiled app even when the suite starts a development server.
const test = base.extend<{}, { productionApp: ProductionApp }>({
    productionApp: [async ({}, use, workerInfo) => {
        const appDir = resolve(__dirname, '..');
        const outputDir = resolve(workerInfo.project.outputDir, 'custodial-signout-production');
        await mkdir(outputDir, { recursive: true });
        const buildLog = resolve(outputDir, 'build.log');
        const startLog = resolve(outputDir, 'start.log');
        const url = 'http://127.0.0.1:3100';
        const env: NodeJS.ProcessEnv = {
            PATH: process.env.PATH,
            ...APP_ENV,
            NEXT_PUBLIC_AUTH_REDIRECT_URL: `${url}/wallet/auth/callback/`,
            NODE_ENV: 'production',
            NEXT_TELEMETRY_DISABLED: '1',
        };
        const next = require.resolve('next/dist/bin/next');
        const launch = (args: string[], logPath: string) => {
            const log = createWriteStream(logPath);
            const child = spawn(process.execPath, [next, ...args], {
                cwd: appDir,
                env,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            child.stdout.pipe(log, { end: false });
            child.stderr.pipe(log, { end: false });
            child.once('close', () => log.end());
            return child;
        };
        const stop = async (child: ChildProcess) => {
            if (child.exitCode !== null || child.signalCode !== null) return;
            const closed = once(child, 'close');
            child.kill('SIGTERM');
            const force = setTimeout(() => child.kill('SIGKILL'), 5_000);
            try {
                await closed;
            } finally {
                clearTimeout(force);
            }
        };
        const build = launch(['build', '--webpack'], buildLog);
        try {
            const [code] = await once(build, 'close');
            expect(code, `next build --webpack; log: ${buildLog}`).toBe(0);
        } finally {
            await stop(build);
        }
        const buildId = (await readFile(resolve(appDir, '.next/BUILD_ID'), 'utf8')).trim();
        expect(buildId).not.toBe('');
        const server = launch(['start', '--hostname', '127.0.0.1', '--port', '3100'], startLog);
        try {
            await expect.poll(async () => {
                if (server.exitCode !== null || server.signalCode !== null) {
                    throw new Error(`next start exited; log: ${startLog}`);
                }
                try {
                    const response = await fetch(`${url}/wallet/`, { signal: AbortSignal.timeout(2_000) });
                    return response.status;
                } catch {
                    await delay(100);
                    return 0;
                }
            }, { timeout: 60_000 }).toBe(200);
            await use({ url, buildId, buildLog, startLog });
        } finally {
            await stop(server);
        }
    }, { scope: 'worker', timeout: 600_000 }],
    baseURL: async ({ productionApp }, use) => use(`${productionApp.url}/wallet/`),
});

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', trace: 'on' });

test.beforeEach(async ({ page, productionApp }) => {
    await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        return (url.origin === productionApp.url && !url.pathname.includes('/api/')) || url.origin === GATEWAY_URL
            ? route.continue()
            : route.abort();
    });
});

async function expectSignIn(page: Page): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Sign in to Paxeer', exact: true })).toBeVisible();
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    await expect(bottomTab(page, 'Settings')).toHaveCount(0);
}

test('custodial sign-out reopens email sign-in across reloads and allows signing in again', async ({ page, productionApp }, testInfo) => {
    await testInfo.attach('production-build', { path: productionApp.buildLog, contentType: 'text/plain' });
    testInfo.annotations.push({ type: 'production-build', description: productionApp.buildId });

    await test.step('Sign out returns to email sign-in', async () => {
        await signIn(page);
        await bottomTab(page, 'Settings').click();
        await page.getByRole('button', { name: /Sign out/ }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click();
        await expectSignIn(page);
    });

    await test.step('Reload preserves email sign-in', async () => {
        await page.reload();
        await expectSignIn(page);
    });

    await test.step('A fresh visit restores email sign-in without onboarding history', async () => {
        await page.goto('about:blank');
        await page.goto('/wallet/');
        await expectSignIn(page);
    });

    await test.step('Back opens the welcome and email sign-in works again', async () => {
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Paxeer Wallet', exact: true })).toBeVisible();
        await page.getByRole('button', { name: /Sign in with email or social/ }).click();
        await requestCode(page);
        await enterCode(page, EMAIL_CODE);
        await expect(page.getByRole('heading', { name: 'Protect this device with a PIN' })).toBeVisible();
        await page.getByRole('button', { name: 'Not now', exact: true }).click();
        await expect(bottomTab(page, 'Settings')).toBeVisible();
    });
    await testInfo.attach('production-start', { path: productionApp.startLog, contentType: 'text/plain' });
});
