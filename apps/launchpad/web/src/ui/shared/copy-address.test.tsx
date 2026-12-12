// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import CopyAddress from './copy-address';

const PHONE = { width: 390, height: 844 };
const address = '0x1234567890abcdef1234567890abcdef12345678';

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

/** The project's own stylesheet (globals.css with the real tokens.css) compiled for the given class names. */
async function compiledCss(classes: string[]) {
  const require = createRequire(join(process.cwd(), 'package.json'));
  const tailwindDir = dirname(require.resolve('tailwindcss/package.json'));
  const appDir = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDir, 'globals.css'), 'utf8'), {
    base: appDir,
    loadStylesheet: async (id: string, base: string) => {
      const path =
        id === 'tailwindcss'
          ? join(tailwindDir, 'index.css')
          : id.startsWith('tailwindcss/')
            ? join(tailwindDir, id.slice('tailwindcss/'.length))
            : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    },
  });
  return compiler.build(classes);
}

/** An address line as the account sheet draws it: the address, the copy control, and an explorer icon 8 px after it. */
function addressLine() {
  return renderToStaticMarkup(
    <main className="px-4 py-4">
      <p id="plain" className="flex items-center gap-2 text-xs text-text-muted">
        <span className="font-mono-sl">0x1234…5678</span>
      </p>
      <p id="line" className="flex items-center gap-2 text-xs text-text-muted">
        <span className="font-mono-sl">0x1234…5678</span>
        <CopyAddress address={address} variant="icon" />
        <a id="explorer" href="#explorer" aria-label="View on explorer" data-keeps-size className="sl-hit-area inline-flex size-4 items-center justify-center rounded-sm">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" />
        </a>
      </p>
      <p id="text-variant" className="mt-12 text-xs">
        <CopyAddress address={address} />
      </p>
    </main>
  );
}

async function copyControlKeepsItsLine() {
  const markup = addressLine();
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${markup}</body></html>`);
  const result = await page.evaluate(() => {
    const copy = document.querySelector<HTMLButtonElement>('#line button')!;
    const explorer = document.getElementById('explorer')!;
    const box = copy.getBoundingClientRect();
    const next = explorer.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const target = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button, a');
    const textVariant = document.querySelector<HTMLButtonElement>('#text-variant button')!;
    return {
      optOut: copy.hasAttribute('data-keeps-size') && copy.classList.contains('sl-hit-area'),
      plain: document.getElementById('plain')!.getBoundingClientRect().height,
      line: document.getElementById('line')!.getBoundingClientRect().height,
      drawn: [box.width, box.height],
      apart: next.left - box.right,
      area: [getComputedStyle(copy, '::after').width, getComputedStyle(copy, '::after').height],
      // 20 px from the icon's centre, up, down and towards the address, lands on the copy control.
      hits: [target(cx, cy - 20) === copy, target(cx, cy + 20) === copy, target(cx - 20, cy) === copy],
      textVariant: textVariant.getBoundingClientRect().height,
      textVariantLine: parseFloat(getComputedStyle(textVariant).lineHeight),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  await page.close();
  expect(result.optOut).toBe(true);
  expect(result.line).toBe(result.plain);
  expect(result.drawn).toEqual([16, 16]);
  expect(result.apart).toBe(8);
  expect(result.area).toEqual(['44px', '44px']);
  expect(result.hits).toEqual([true, true, true]);
  expect(result.textVariant).toBe(result.textVariantLine);
  expect(result.overflow).toBe(0);
}

test('copyControlKeepsItsLine', copyControlKeepsItsLine, 60_000);
