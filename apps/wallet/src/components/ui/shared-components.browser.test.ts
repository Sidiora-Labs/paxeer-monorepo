import { createServer, type Server } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { themeStyleSheet } from '@/theme/styles';
import { COPY_FEEDBACK_MS } from '@/theme/motion';

let browser: Browser;
let server: Server;
let origin: string;
let clientScript: string;
let contexts: BrowserContext[] = [];

beforeAll(async () => {
  const directory = path.resolve('src/components/ui');
  const entry = 'wallet-kit-browser';
  const result = await build({
    configFile: false,
    root: process.cwd(),
    logLevel: 'error',
    resolve: {
      alias: {
        '@': path.resolve('src'),
        '@sidioralabs/paxeer-wallet-core': path.resolve('../../sdk/wallet-core/src'),
      },
      dedupe: ['react', 'react-dom'],
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      'process.env': JSON.stringify(
        Object.fromEntries(
          Object.entries(process.env).filter(([name]) => name.startsWith('NEXT_PUBLIC_'))
        )
      ),
    },
    esbuild: { jsx: 'automatic', jsxDev: false },
    plugins: [
      {
        name: 'wallet-kit-browser',
        resolveId(id) {
          if (id === entry) return `\0${entry}`;
        },
        load(id) {
          if (id !== `\0${entry}`) return;
          return `
          import React, { useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import { flushSync } from 'react-dom';
          import { App } from 'konsta/react';
          import { Switch, ErrorState } from ${JSON.stringify(path.join(directory, 'primitives.tsx'))};
          import { AddressPill, CopyButton, Radio, Checkbox } from ${JSON.stringify(path.join(directory, 'controls.tsx'))};
          import { Avatar, ChangeChip } from ${JSON.stringify(path.join(directory, 'identity.tsx'))};
          import { Progress, StepIndicator } from ${JSON.stringify(path.join(directory, 'feedback.tsx'))};
          import { AmountCell, FitText } from ${JSON.stringify(path.join(directory, 'amount.tsx'))};
          import { resolveTheme } from ${JSON.stringify(path.resolve('src/theme/resolve.ts'))};
          import { DEFAULT_ENVIRONMENT } from ${JSON.stringify(path.resolve('src/theme/schema.ts'))};
          import ${JSON.stringify(path.resolve('src/app/globals.css'))};
          const h = React.createElement;
          const root = createRoot(document.getElementById('root'));
          function Controls() {
            const [checked, setChecked] = useState(false);
            return h(React.Fragment, null,
              h(Switch, { label: 'Notifications', checked, onCheckedChange: setChecked }),
              h(Radio, { label: 'First', name: 'choice', value: 'first', checked: !checked, onChange: () => setChecked(false) }),
              h(Radio, { label: 'Second', name: 'choice', value: 'second', checked, onChange: () => setChecked(true) }),
              h(Checkbox, { label: 'Show balances', checked, onCheckedChange: setChecked }),
              h(Progress, { value: 0.5, label: 'Progress' }),
              h(StepIndicator, { current: 2, total: 4, label: 'Step 2 of 4' }),
              h(ChangeChip, { sign: 'up', variant: 'filled' }, '2.5%'),
              h(ChangeChip, { sign: 'down', variant: 'filled' }, '2.5%'),
              ...[20, 28, 32, 40, 64].map(size => h(Avatar, { key: size, size, name: 'Account ' + size, initials: 'MA' })),
              h(ErrorState, { title: 'Prices unavailable', message: 'Check your connection', onRetry() {} })
            );
          }
          function Copies() {
            const [success, setSuccess] = useState(0);
            const [failure, setFailure] = useState(0);
            return h(React.Fragment, null,
              h(AddressPill, {
                address: 'wallet-address', display: 'wallet-address', label: 'Copy address',
                onCopied: () => setSuccess(value => value + 1), onCopyFailed: () => setFailure(value => value + 1)
              }),
              h(CopyButton, { value: 'transaction-hash', label: 'Copy hash' }),
              h('output', { id: 'copy-outcome' }, success + ':' + failure)
            );
          }
          function Figures() {
            const [value, setValue] = useState('123456789012345678901234567890.123456789');
            return h(React.Fragment, null,
              h(AmountCell, { label: 'Amount', value, onValueChange: setValue }),
              h(AmountCell, { label: 'Balance', value: '123456789012345.12' }),
              h(FitText, { size: 'display' }, '$123456789012345.12')
            );
          }
          function ScrollCopies() {
            return h('div', { id: 'clip', style: { height: '300px', overflow: 'hidden' } },
              h('div', { id: 'scroller', style: { position: 'relative', height: '100%', overflowY: 'auto' } },
                ...Array.from({ length: 24 }, (_, index) => h('div', { key: index, style: { minHeight: '80px' } },
                  h('span', null, 'Transaction ' + index),
                  h(CopyButton, { value: String(index), label: 'Copy transaction ' + index })
                ))
              )
            );
          }
          window.renderKit = (kind, scheme, platform, scale) => {
            document.documentElement.dataset.interface = innerWidth < 768 ? 'phone' : 'desktop';
            document.documentElement.dataset.platform = platform;
            document.documentElement.dataset.theme = scheme;
            document.documentElement.style.colorScheme = scheme;
            const theme = resolveTheme({ theme: scheme }, DEFAULT_ENVIRONMENT);
            for (const [key, value] of Object.entries(theme.properties)) document.documentElement.style.setProperty(key, value);
            document.documentElement.style.fontSize = (16 * scale) + 'px';
            document.getElementById('root').style.cssText = 'padding:16px;max-width:480px;margin:auto;display:flex;flex-direction:column;gap:16px;min-width:0';
            const Component = { controls: Controls, copies: Copies, figures: Figures, scroll: ScrollCopies }[kind];
            flushSync(() => root.render(h(App, { theme: platform === 'android' ? 'material' : 'ios', dark: true }, h(Component))));
          };
        `;
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      rollupOptions: { input: entry, output: { format: 'iife', inlineDynamicImports: true } },
    },
  });
  if (!('output' in result)) throw new Error('The component bundle is missing');
  clientScript = result.output
    .filter((output) => output.type === 'chunk')
    .map((output) => output.code)
    .join('\n');
  const css = result.output
    .flatMap((output) =>
      output.type === 'asset' && output.fileName.endsWith('.css') ? [output.source] : []
    )
    .join('\n');
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themeStyleSheet()}${css}</style></head><body><div id="root"></div></body></html>`;
  server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url === '/clipboard-denied')
      response.setHeader('Permissions-Policy', 'clipboard-write=()');
    response.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('The component page is not listening');
  origin = `http://localhost:${address.port}`;
  browser = await chromium.launch({ headless: true });
}, 120_000);

afterEach(async () => {
  await Promise.all(contexts.map((context) => context.close()));
  contexts = [];
});

afterAll(async () => {
  await browser?.close();
  if (server)
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
});

async function render(
  kind: string,
  scheme = 'dark',
  platform = 'ios',
  width = 390,
  scale = 1,
  route = '/'
) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  contexts.push(context);
  const page = await context.newPage();
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto(origin + route);
  await page.addScriptTag({ content: clientScript });
  if (errors.length) throw errors[0];
  await page
    .waitForFunction(
      () => typeof (window as unknown as { renderKit?: unknown }).renderKit === 'function',
      null,
      { timeout: 10_000 }
    )
    .catch((cause: unknown) => {
      throw (
        errors[0] ?? new Error('The component bundle did not define window.renderKit', { cause })
      );
    });
  if (errors.length) throw errors[0];
  await page.evaluate(
    ([kind, scheme, platform, scale]) => {
      (
        window as unknown as {
          renderKit: (kind: string, scheme: string, platform: string, scale: number) => void;
        }
      ).renderKit(String(kind), String(scheme), String(platform), Number(scale));
    },
    [kind, scheme, platform, scale]
  );
  return page;
}

async function contrast(page: Page, selector: string, property = 'color') {
  return page.locator(selector).evaluate((element, property) => {
    const style = getComputedStyle(element);
    const channels = (value: string) =>
      value
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number);
    const luminance = (color: number[]) =>
      color
        .map((value) => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        })
        .reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
    const background = getComputedStyle(
      property === 'color' ? element : document.body
    ).backgroundColor;
    const a = luminance(channels(style.getPropertyValue(property)));
    const b = luminance(channels(background));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, property);
}

async function material_switch_thumb_moves_and_platform_controls_use_wallet_colours() {
  for (const scheme of ['dark', 'light']) {
    const page = await render('controls', scheme, 'android');
    const toggle = page.locator('.k-toggle');
    const thumb = toggle.locator(':scope > span');
    const before = await thumb.boundingBox();
    expect(before).not.toBeNull();
    expect(before!.width).toBeGreaterThan(0);
    expect(before!.height).toBeGreaterThan(0);
    expect(await thumb.isVisible()).toBe(true);
    expect(await toggle.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
      await page
        .locator('[data-ui=step-indicator] > span:last-child')
        .evaluate((element) => getComputedStyle(element).backgroundColor)
    );
    await page.getByRole('switch', { name: 'Notifications' }).check();
    const after = await thumb.boundingBox();
    expect(after!.x).toBeGreaterThan(before!.x);
    expect(await thumb.isVisible()).toBe(true);
    const colours = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const toggle = document.querySelector('.k-toggle')!;
      const fill = root.getPropertyValue('--color-action-fill').trim();
      const thumb = toggle.querySelector(':scope > span > span:not(.k-touch-ripple-wave)')!;
      return {
        fill,
        track: getComputedStyle(toggle).backgroundColor,
        thumb: getComputedStyle(thumb).backgroundColor,
        expectedThumb: root.getPropertyValue('--color-switch-thumb').trim(),
        checkedRadio: getComputedStyle(document.querySelector('[data-ui=radio] input:checked + i')!)
          .backgroundColor,
        checkbox: getComputedStyle(document.querySelector('[data-ui=checkbox] > i')!)
          .backgroundColor,
      };
    });
    // CSSOM normalises token colours and rendered fills through the same browser.
    const expected = await page.evaluate((colours) => {
      const probe = document.createElement('span');
      document.body.append(probe);
      probe.style.backgroundColor = colours.fill;
      const fill = getComputedStyle(probe).backgroundColor;
      probe.style.backgroundColor = colours.expectedThumb;
      const thumb = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { fill, thumb };
    }, colours);
    expect(colours.track).toBe(expected.fill);
    expect(colours.checkedRadio).toBe(expected.fill);
    expect(colours.checkbox).toBe(expected.fill);
    expect(colours.thumb).toBe(expected.thumb);
    await page.close();
  }
}

async function change_chips_avatar_text_and_progress_remain_legible_in_both_themes() {
  for (const scheme of ['dark', 'light']) {
    const page = await render('controls', scheme);
    for (const sign of ['up', 'down']) {
      const chip = page.locator(`[data-sign=${sign}]`);
      const tone = sign === 'up' ? 'success' : 'danger';
      expect(await chip.getAttribute('class')).toContain(`bg-pax-${tone}-container`);
      expect(await chip.getAttribute('class')).toContain(`text-pax-${tone}`);
      expect(await chip.getAttribute('class')).toContain('h-control-xs');
      expect(await contrast(page, `[data-sign=${sign}]`)).toBeGreaterThanOrEqual(4.5);
    }
    for (const size of [20, 28, 32, 40, 64]) {
      const initials = page.getByRole('img', { name: `Account ${size}` }).locator('span');
      expect(await initials.getAttribute('class')).not.toContain('text-size-');
      expect(
        await initials.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))
      ).toBeGreaterThanOrEqual(11);
    }
    expect(
      await contrast(page, '[data-ui=step-indicator] > span:last-child', 'background-color')
    ).toBeGreaterThanOrEqual(3);
    expect(await contrast(page, '.k-progressbar', 'background-color')).toBeGreaterThanOrEqual(3);
    expect(await page.getByRole('button', { name: 'Try again', exact: true }).count()).toBe(1);
    await page.close();
  }
}

async function address_pill_copies_with_a_check_for_1200_ms_and_no_toast() {
  expect(COPY_FEEDBACK_MS).toBe(1200);
  const page = await render('copies');
  await page.evaluate(() => {
    const status = document
      .querySelector('[data-ui=address-pill]')!
      .parentElement!.querySelector('[role=status]')!;
    const times: number[] = [];
    (window as unknown as { feedbackTimes: number[] }).feedbackTimes = times;
    new MutationObserver(() => times.push(performance.now())).observe(status, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await page.getByRole('button', { name: 'Copy address', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-ui=address-pill] .lucide-check'));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('wallet-address');
  expect(await page.locator('[data-ui=address-pill]').getAttribute('aria-label')).toBe('Copied');
  expect(
    await page
      .locator('[data-ui=address-pill]')
      .evaluate(
        (element) => element.parentElement!.querySelector('[aria-live=polite]')!.textContent
      )
  ).toBe('Copied');
  await page.waitForFunction(() => document.querySelector('[data-ui=address-pill] .lucide-copy'));
  const times = await page.evaluate(
    () => (window as unknown as { feedbackTimes: number[] }).feedbackTimes
  );
  expect(times).toHaveLength(2);
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(COPY_FEEDBACK_MS - 10);
  expect(times[1] - times[0]).toBeLessThan(COPY_FEEDBACK_MS + 500);
  expect(await page.locator('[data-ui=address-pill]').getAttribute('aria-label')).toBe(
    'Copy address'
  );
  expect(await page.locator('#copy-outcome').textContent()).toBe('1:0');
  expect(await page.locator('[data-ui=toast]').count()).toBe(0);
  await page.getByRole('button', { name: 'Copy hash', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-ui=copy-control] .lucide-check'));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('transaction-hash');
}

async function clipboard_refusal_does_not_announce_a_copy() {
  const page = await render('copies', 'dark', 'ios', 390, 1, '/clipboard-denied');
  // The header blocks writeText, but Chromium still permits the legacy copy fallback.
  await page.evaluate(() => {
    document.execCommand = () => false;
  });
  await page.getByRole('button', { name: 'Copy address', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#copy-outcome')?.textContent === '0:1');
  await page.getByRole('button', { name: 'Copy hash', exact: true }).click();
  expect(await page.locator('[role=status]').allTextContents()).toEqual(['', '']);
  expect(await page.locator('.lucide-check').count()).toBe(0);
  expect(await page.getByRole('button', { name: 'Copy hash', exact: true }).count()).toBe(1);
}

async function address_pill_second_copy_restarts_the_full_feedback_time() {
  const page = await render('copies');
  const duration = await page.evaluate(() => {
    const pill = document.querySelector<HTMLButtonElement>('[data-ui=address-pill]')!;
    const outcome = document.querySelector('#copy-outcome')!;
    return new Promise<number>((resolve) => {
      let secondCopyAt = 0;
      const observer = new MutationObserver(() => {
        if (!pill.querySelector('.lucide-check')) {
          observer.disconnect();
          resolve(secondCopyAt ? performance.now() - secondCopyAt : 0);
        } else if (outcome.textContent === '1:0') {
          setTimeout(() => pill.click(), 600);
        } else if (outcome.textContent === '2:0') {
          secondCopyAt = performance.now();
        }
      });
      observer.observe(outcome, { childList: true, characterData: true, subtree: true });
      observer.observe(pill, { attributes: true, attributeFilter: ['aria-label'] });
      pill.click();
    });
  });
  expect(await page.locator('#copy-outcome').textContent()).toBe('2:0');
  expect(duration).toBeGreaterThanOrEqual(COPY_FEEDBACK_MS - 10);
  expect(duration).toBeLessThan(COPY_FEEDBACK_MS + 500);
}

async function checkAmountAndCopyScrollBoxes(width: number, scheme: string) {
  const page = await render('figures', scheme, 'ios', width, 2);
  for (const selector of ['[data-ui=amount-cell]', '[data-ui=fit-text]']) {
    for (const element of await page.locator(selector).all()) {
      expect(await element.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
  }
  const input = page.locator('[data-ui=amount-cell] input');
  expect(await input.inputValue()).toBe('123456789012345678901234567890.123456789');
  expect(await input.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  await page.close();
  const copies = await render('scroll', scheme, 'ios', width, 2);
  expect(
    await copies.locator('#clip').evaluate((node) => node.scrollHeight === node.clientHeight)
  ).toBe(true);
  await copies.locator('#scroller').evaluate((node) => (node.scrollTop = node.scrollHeight));
  const last = copies.getByRole('button', { name: 'Copy transaction 23', exact: true });
  expect(await last.isVisible()).toBe(true);
  const lastBox = await last.boundingBox();
  const scrollBox = await copies.locator('#scroller').boundingBox();
  expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(scrollBox!.y + scrollBox!.height);
  expect(
    await copies
      .locator('[data-ui=copy-control]')
      .last()
      .evaluate((node) => getComputedStyle(node).position)
  ).toBe('relative');
  await copies.close();
}

function shared_retry_wording_and_unused_entry_points_are_consistent() {
  const directory = path.resolve('src/components/ui');
  const sources = readdirSync(directory).filter(
    (file) => /\.tsx?$/.test(file) && !file.includes('.test.')
  );
  const text = sources.map((file) => readFileSync(path.join(directory, file), 'utf8')).join('\n');
  expect(text).not.toMatch(/['"](?:Retry|Try Again)['"]/);
  expect(sources).not.toContain('NetworkErrorScreen.tsx');
  expect(sources).not.toContain('input-otp.tsx');
  expect(text).not.toMatch(/from ['"].*(?:NetworkErrorScreen|input-otp)['"]/);
}

test(
  material_switch_thumb_moves_and_platform_controls_use_wallet_colours.name,
  material_switch_thumb_moves_and_platform_controls_use_wallet_colours,
  30_000
);
test(
  change_chips_avatar_text_and_progress_remain_legible_in_both_themes.name,
  change_chips_avatar_text_and_progress_remain_legible_in_both_themes,
  30_000
);
test(
  address_pill_copies_with_a_check_for_1200_ms_and_no_toast.name,
  address_pill_copies_with_a_check_for_1200_ms_and_no_toast,
  30_000
);
test(
  address_pill_second_copy_restarts_the_full_feedback_time.name,
  address_pill_second_copy_restarts_the_full_feedback_time,
  30_000
);
test(
  clipboard_refusal_does_not_announce_a_copy.name,
  clipboard_refusal_does_not_announce_a_copy,
  30_000
);
test.each([
  { width: 390, scheme: 'dark' },
  { width: 390, scheme: 'light' },
  { width: 1280, scheme: 'dark' },
  { width: 1280, scheme: 'light' },
])(
  'amount_measurements_and_copy_announcements_stay_inside_their_scroll_boxes $width px $scheme',
  ({ width, scheme }) => checkAmountAndCopyScrollBoxes(width, scheme),
  30_000
);
test(
  shared_retry_wording_and_unused_entry_points_are_consistent.name,
  shared_retry_wording_and_unused_entry_points_are_consistent
);
