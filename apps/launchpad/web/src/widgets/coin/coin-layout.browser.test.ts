import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { expect, test } from 'vitest';

async function coinFirstTradeAndPhoneComposition() {
  const repository = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../../..');
  const server = spawn(process.execPath, ['tools/ui-check/surfaces/launchpad/start.mjs'], {
    cwd: repository,
    env: { ...process.env, NODE_EXTRA_CA_CERTS: resolve(tmpdir(), 'launchpad-ui-certificates/sidiora.test.pem') },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', bytes => { output += bytes; });
  server.stderr.on('data', bytes => { output += bytes; });
  const origin = 'https://sidiora.test:4173';
  const browser = await chromium.launch();
  try {
    const deadline = Date.now() + 90_000;
    while (true) {
      try {
        const ca = await readFile(resolve(tmpdir(), 'launchpad-ui-certificates/sidiora.test.pem'));
        await new Promise<void>((accept, reject) => {
          const probe = request(`${origin}/`, { ca, timeout: 1000 }, response => {
            response.resume();
            response.on('end', () => response.statusCode === 200 ? accept() : reject(new Error(`Page returned ${response.statusCode}`)));
          });
          probe.on('timeout', () => probe.destroy(new Error('Page did not answer')));
          probe.on('error', reject);
          probe.end();
        });
        break;
      } catch (error) {
        if (server.exitCode !== null || Date.now() >= deadline) throw new Error(`${String(error)}\n${output}`);
        await new Promise(accept => setTimeout(accept, 100));
      }
    }
    for (const colorScheme of ['dark', 'light'] as const) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme, serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        await page.goto(`${origin}/coin/0x1111111111111111111111111111111111111111?render=empty`);
        await page.locator('[data-shell-ready]').waitFor();
        await page.locator('[data-coin-header="ready"]').waitFor();
        await page.locator('[data-chart-empty]').waitFor();
        await page.locator('[data-freshness-chip="waiting"]').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const composition = await page.evaluate(() => {
          const header = document.querySelector<HTMLElement>('[data-coin-header="ready"]')!;
          const toolbar = document.querySelector<HTMLElement>('[data-chart-toolbar]')!;
          const rows = [...header.children].map(element => element.getBoundingClientRect());
          const controls = toolbar.querySelector<HTMLElement>('[data-chart-controls]')!;
          const controlRows = [...controls.children].filter(element => getComputedStyle(element).display !== 'none').map(element => element.getBoundingClientRect());
          const toolbarStatus = toolbar.querySelector<HTMLElement>('[role="status"]')!;
          const canvas = document.querySelector<HTMLElement>('[data-chart-canvas]')!;
          const empty = document.querySelector<HTMLElement>('[data-chart-empty]')!;
          return {
            rows: rows.length,
            identityAboveValue: rows[0].bottom <= rows[1].top,
            headerRowsDoNotWrap: rows.every(row => row.width <= header.clientWidth),
            singleControlRow: controlRows.every(row => row.top < controlRows[0].bottom && row.bottom > controlRows[0].top),
            controlsScroll: controls.scrollWidth > controls.clientWidth && getComputedStyle(controls).overflowX === 'auto',
            toolbarFits: toolbar.scrollWidth <= toolbar.clientWidth,
            statusBelowControls: toolbarStatus.getBoundingClientRect().top >= controls.getBoundingClientRect().bottom,
            libraryHidden: getComputedStyle(canvas).visibility === 'hidden' && [...canvas.querySelectorAll('iframe')].every(frame => getComputedStyle(frame).visibility === 'hidden'),
            canvasInert: canvas.hasAttribute('inert') && canvas.getAttribute('aria-hidden') === 'true',
            emptyText: empty.textContent,
            chartText: document.querySelector<HTMLElement>('section[aria-label="Price chart"]')!.innerText,
            retryCount: [...document.querySelectorAll('section[aria-label="Price chart"] button')].filter(button => button.textContent === 'Try again').length,
            retryHidden: [...document.querySelectorAll('section[aria-label="Price chart"] button')].filter(button => button.textContent === 'Try again').every(button => getComputedStyle(button).display === 'none' && button.hasAttribute('inert') && button.getAttribute('aria-hidden') === 'true'),
            chartWarning: document.querySelector('section[aria-label="Price chart"] [role="alert"], section[aria-label="Price chart"] .lucide-circle-alert') !== null,
            neutralChip: document.querySelector('[data-freshness-chip="waiting"]')!.textContent,
            directionChip: header.querySelector('[data-change]') !== null,
            sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          };
        });
        expect(composition.rows).toBe(2);
        expect(composition.identityAboveValue).toBe(true);
        expect(composition.headerRowsDoNotWrap).toBe(true);
        // The chart controls keep one line that scrolls sideways; the status takes a line of its own below them.
        expect(composition.singleControlRow).toBe(true);
        expect(composition.controlsScroll).toBe(true);
        expect(composition.toolbarFits).toBe(true);
        expect(composition.statusBelowControls).toBe(true);
        expect(composition.libraryHidden).toBe(true);
        expect(composition.canvasInert).toBe(true);
        expect(composition.emptyText).toContain('No trades yet');
        expect(composition.emptyText).toContain('The chart starts with the first trade.');
        expect(composition.emptyText).toContain('Opening price');
        expect(composition.chartText).not.toMatch(/Try again|No data|No Data|Data is unavailable/);
        expect(composition.chartWarning).toBe(false);
        expect(composition.retryCount).toBe(1);
        expect(composition.retryHidden).toBe(true);
        expect(composition.neutralChip).toBe('Waiting for trades');
        expect(composition.directionChip).toBe(false);
        expect(composition.sideways).toBe(false);
        await page.locator('[data-coin-header="ready"] button[aria-haspopup="menu"]').click();
        await page.getByRole('menuitem', { name: 'Share coin link', exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Chart options', exact: true }).click();
        const menu = page.getByRole('menu', { name: 'Chart options', exact: true });
        await menu.waitFor();
        expect(await menu.textContent()).toContain('Currency');
        expect(await menu.textContent()).toContain('Trade markers');
        await page.keyboard.press('Escape');
        expect(await menu.count()).toBe(0);
        const cta = page.locator('[data-mobile-trade-cta]');
        await cta.waitFor();
        const ctaBox = await cta.boundingBox();
        const navigationBox = await page.getByRole('navigation', { name: 'Mobile navigation', exact: true }).boundingBox();
        expect(ctaBox!.y + ctaBox!.height).toBeLessThanOrEqual(navigationBox!.y);
        await page.evaluate(() => {
          const root = document.documentElement;
          root.style.fontSize = `${parseFloat(getComputedStyle(root).fontSize) * 2}px`;
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await page.goto(`${origin}/coin/0x1111111111111111111111111111111111111111`);
        await page.locator('[data-coin-header="ready"] [data-freshness-chip] .sr-only').waitFor({ state: 'attached' });
        await page.evaluate(() => {
          const sizes = [...document.querySelectorAll<HTMLElement>('*')].map(element => [element, parseFloat(getComputedStyle(element).fontSize)] as const);
          for (const [element, size] of sizes) element.style.setProperty('font-size', `${size * 2}px`, 'important');
        });
        const valueRow = page.locator('[data-coin-header-row="value"]');
        expect(await valueRow.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        await page.locator('[data-coin-header="ready"] button[aria-haspopup="menu"]').click();
        await page.getByRole('menuitem', { name: 'Share coin link', exact: true }).waitFor();
        await page.keyboard.press('Escape');
        for (const width of [834, 1440, 1920]) {
          await page.setViewportSize({ width, height: 900 });
          await page.goto(`${origin}/coin/0x1111111111111111111111111111111111111111?render=empty`);
          await page.locator('[data-coin-header="ready"] button[aria-label="Share coin link"]').waitFor();
        }
        for (const width of [390, 1440]) {
          const holdersContext = await browser.newContext({ viewport: { width, height: 900 }, colorScheme, serviceWorkers: 'block' });
          try {
            const holdersPage = await holdersContext.newPage();
            await holdersPage.goto(`${origin}/coin/0x1111111111111111111111111111111111111111?render=holders`);
            await holdersPage.locator('.coin-holders-table tbody tr:has-text("Science community")').waitFor();
            await holdersPage.evaluate(() => document.fonts.ready);
            const table = await holdersPage.locator('[aria-label="Token holders table"]').evaluate(region => {
              const table = region.querySelector('table')!;
              const heads = [...table.querySelectorAll<HTMLElement>('th')];
              const rows = [...table.querySelectorAll<HTMLElement>('tbody tr')];
              const sortDescriptions = [...table.querySelectorAll<HTMLElement>('th .sr-only')];
              const addresses = [...table.querySelectorAll<HTMLElement>('tbody [data-holder-address]')];
              const oneLine = (element: HTMLElement) => {
                const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                const rects: DOMRect[] = [];
                while (walker.nextNode()) {
                  if (!walker.currentNode.textContent?.trim()) continue;
                  const range = document.createRange();
                  range.selectNodeContents(walker.currentNode);
                  rects.push(...range.getClientRects());
                }
                return rects.length > 0 && rects.every(rect => Math.abs(rect.top - rects[0].top) < 1);
              };
              const headingsFit = heads.every(head => {
                const range = document.createRange();
                range.selectNodeContents(head.querySelector(':scope > button > span:first-child') ?? head);
                const box = head.getBoundingClientRect();
                return [...range.getClientRects()].every(rect => rect.left >= box.left && rect.right <= box.right);
              });
              return {
                rows: rows.length,
                named: rows.some(row => row.textContent?.includes('Science community')),
                anonymous: rows.some(row => row.textContent?.includes('0x5555...5555')),
                headingsFit,
                sortDescriptions: sortDescriptions.map(description => description.textContent),
                sortDescriptionsClipped: sortDescriptions.every(description => {
                  const style = getComputedStyle(description);
                  const box = description.getBoundingClientRect();
                  return style.position === 'absolute' && style.overflow === 'hidden' && box.width <= 1 && box.height <= 1;
                }),
                headingsNoWrap: heads.every(head => getComputedStyle(head).whiteSpace === 'nowrap'),
                addressesShortened: addresses.length === 2 && addresses.every(address => /^0x[0-9a-f]{4}\.\.\.[0-9a-f]{4}$/.test(address.textContent ?? '') && oneLine(address)),
                numbersOneLine: [...table.querySelectorAll<HTMLElement>('td[data-numeric]')].every(oneLine),
                internalScroll: region.scrollWidth > region.clientWidth && getComputedStyle(region).overflowX === 'auto',
                pageFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
              };
            });
            expect(table.rows).toBe(2);
            expect(table.named).toBe(true);
            expect(table.anonymous).toBe(true);
            expect(table.headingsFit).toBe(true);
            expect(table.sortDescriptions).toEqual([', sorted descending', ', sortable']);
            expect(table.sortDescriptionsClipped).toBe(true);
            expect(table.headingsNoWrap).toBe(true);
            expect(table.addressesShortened).toBe(true);
            expect(table.numbersOneLine).toBe(true);
            if (width === 390) expect(table.internalScroll).toBe(true);
            expect(table.pageFits).toBe(true);
          } finally {
            await holdersContext.close();
          }
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${origin}/coin/0x1111111111111111111111111111111111111111?render=error`);
        await page.locator('[data-coin-header="degraded"]').waitFor();
        await page.locator('[data-chart-toolbar]').waitFor();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      try {
        process.kill(-server.pid, 'SIGTERM');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    }
    await new Promise<void>(accept => { if (server.exitCode !== null || server.signalCode !== null) accept(); else server.once('exit', () => accept()); });
  }
}

test(coinFirstTradeAndPhoneComposition, { timeout: 150_000 }, coinFirstTradeAndPhoneComposition);
