// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import DmcaPage from './dmca/page';
import DoNotSellPage from './do-not-sell/page';

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

const PHONE = { width: 390, height: 844 };
// Wider than the phone touch rule (834 px) and narrower than lg, where the documents' navigation becomes a side column.
const DESKTOP = { width: 900, height: 844 };

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});

/** The project's own stylesheet (globals.css with the real tokens.css) compiled for the given class names, with docs.css after it. */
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
  return `${compiler.build(classes)}\n${readFileSync(join(appDir, 'docs/docs.css'), 'utf8')}`;
}

/** Each list line of the documents that holds a link or the cookie control, measured in a 358 px column. */
async function measureLines(markup: string, viewport: typeof PHONE, phone: boolean) {
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div class="sl-documents"><div style="width:358px;margin:64px 16px">${markup}</div></div></body></html>`);
  const result = await page.evaluate(() => {
    const article = document.querySelector('article')!;
    const lines = [...article.querySelectorAll('li')].filter(line => line.querySelector('a, button'));
    return lines.map(line => {
      const control = line.querySelector<HTMLElement>('a, button')!;
      control.scrollIntoView({ block: 'center' });
      const box = control.getBoundingClientRect();
      const cx = box.left + Math.min(box.width / 2, 20);
      const cy = box.top + box.height / 2;
      const hit = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('a, button') === control;
      const area = getComputedStyle(control, '::after');
      const style = getComputedStyle(control);
      return {
        text: (line.textContent ?? '').trim().slice(0, 24),
        kind: control.tagName.toLowerCase(),
        line: Math.round(line.getBoundingClientRect().height * 10) / 10,
        lineHeight: parseFloat(getComputedStyle(line).lineHeight),
        display: style.display,
        minHeight: style.minHeight,
        area: [parseFloat(area.width) || 0, parseFloat(area.height) || 0],
        hits: [hit(cx, cy - 20), hit(cx, cy + 20)],
      };
    });
  });
  await page.close();
  return result;
}

/**
 * Documents on a phone: a link inside a list line is a plain inline link, so the line keeps the
 * height it has on a desktop; the "Cookie preferences" control in its sentence keeps its line too
 * and takes a 44 px touch area.
 */
async function docsListLinksAreInline() {
  for (const [name, Page] of [['dmca', DmcaPage], ['do-not-sell', DoNotSellPage]] as const) {
    const markup = renderToStaticMarkup(<Page />);
    const phone = await measureLines(markup, PHONE, true);
    const desktop = await measureLines(markup, DESKTOP, false);
    if (process.env.INLINE_CONTROL_REPORT) for (const [index, line] of phone.entries()) console.info(`docs ${name} "${line.text}": phone ${line.line} desktop ${desktop[index].line} text ${line.lineHeight} ${line.kind} ${line.display} area ${line.area.join('x')}`);
    expect(phone.length, `${name}: list lines with a link`).toBeGreaterThan(0);
    phone.forEach((line, index) => {
      expect(line.line, `${name} "${line.text}" keeps its line`).toBe(desktop[index].line);
      expect(line.minHeight, `${name} "${line.text}" takes no phone minimum`).not.toBe('44px');
      if (line.kind === 'a') expect(line.display, `${name} "${line.text}" is an inline link`).toBe('inline');
      else {
        expect(line.area[0], `${name} "${line.text}" touch width`).toBeGreaterThanOrEqual(44);
        expect(line.area[1], `${name} "${line.text}" touch height`).toBeGreaterThanOrEqual(44);
        expect(line.hits, `${name} "${line.text}" touch area`).toEqual([true, true]);
      }
    });
    // A single-line entry with a link is one text line high.
    const telegram = phone.find(line => line.text.startsWith('Telegram'));
    if (telegram) expect(telegram.line).toBeLessThanOrEqual(telegram.lineHeight * 2);
  }
}

test('docsListLinksAreInline', docsListLinksAreInline, 60_000);
