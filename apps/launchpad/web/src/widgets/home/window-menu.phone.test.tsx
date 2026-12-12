// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { WindowMenu } from './window-menu';
import { WordTabs } from './word-tabs';

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1024, height: 844 };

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

/**
 * `line` is the element whose size the control must leave alone: the control's parent unless named (the
 * nearest ancestor or, failing that, the first element matching it). `compare: 'width'` checks the room it
 * leaves to the text beside it instead of the height of its line.
 */
interface Probe { control: string; line?: string; compare?: 'height' | 'width' }

/**
 * Lays the markup out in a 358 px column at a phone width and at a desktop width, where the phone
 * minimum does not apply, and measures each control: its drawn box, the height of its line and the
 * touch area around it.
 */
async function measure(markup: string, probes: Probe[]) {
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const read = async (viewport: typeof PHONE, phone: boolean) => {
    const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone });
    await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div style="width:358px;margin:64px 16px">${markup}</div></body></html>`);
    const values = await page.evaluate(list => list.map(({ control: selector, line: lineSelector }) => {
      const control = document.querySelector<HTMLElement>(selector);
      if (!control) return null;
      const line = (lineSelector ? control.closest(lineSelector) ?? document.querySelector(lineSelector) : control.parentElement) as HTMLElement;
      // Bring it on screen first: a wide table scrolls sideways inside its container.
      control.scrollIntoView({ block: 'center', inline: 'nearest' });
      const lineBox = line.getBoundingClientRect();
      const box = control.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      // A touch lands on the control, or on the touch area of a small neighbour that shares it, never on plain content.
      const target = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('a, button, [role="button"]');
        return hit === control || (!!hit && hit.matches('.sl-hit-area[data-keeps-size]'));
      };
      const area = getComputedStyle(control, '::after');
      return {
        optOut: control.hasAttribute('data-keeps-size') && control.classList.contains('sl-hit-area'),
        drawn: [Math.round(box.width * 10) / 10, Math.round(box.height * 10) / 10],
        line: Math.round(lineBox.height * 10) / 10,
        lineWidth: Math.round(lineBox.width * 10) / 10,
        area: [parseFloat(area.width) || 0, parseFloat(area.height) || 0],
        // 20 px above and below the control's centre still lands on it.
        hits: [target(cx, cy - 20), target(cx, cy + 20)],
      };
    }), probes);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await page.close();
    return { values, overflow };
  };
  return { phone: await read(PHONE, true), desktop: await read(DESKTOP, false) };
}

/**
 * A panel's window menu in its tab row on a phone: the trigger keeps its drawn 26 px (the row's
 * height stays that of the desktop row) and a touch within 22 px of its centre, above or below,
 * still lands on it: a touch area of at least 44 x 44 px that takes no room in the row.
 */
async function windowMenuHasAFortyFourTouchArea() {
  const windows = [{ value: '1h', label: '1h' }, { value: '24h', label: '24h' }, { value: '7d', label: '7d' }] as const;
  const markup = renderToStaticMarkup(
    <WordTabs
      label="Ranking"
      options={[{ value: 'trending', label: 'Trending' }, { value: 'newest', label: 'Newest' }]}
      value="trending"
      onChange={() => undefined}
      trailing={<WindowMenu label="Change window" windows={windows} value="24h" onChange={() => undefined} />}
    />
  );
  const probe = { control: 'button[aria-haspopup="menu"]', line: '[data-tab-scroller]' };
  const result = await measure(markup, [{ control: probe.control, line: 'div' }]);
  const phone = result.phone.values[0]!;
  const desktop = result.desktop.values[0]!;
  if (process.env.INLINE_CONTROL_REPORT) console.info(`window menu: phone drawn ${phone.drawn.join('x')} row ${phone.line} area ${phone.area.join('x')} hits ${phone.hits.join(',')}; desktop drawn ${desktop.drawn.join('x')} row ${desktop.line}`);
  expect(phone.drawn, 'the trigger keeps its drawn size').toEqual(desktop.drawn);
  expect(phone.drawn[1]).toBeLessThan(30);
  expect(phone.line, 'the row keeps its height').toBe(desktop.line);
  expect(phone.area[0], 'touch width').toBeGreaterThanOrEqual(44);
  expect(phone.area[1], 'touch height').toBeGreaterThanOrEqual(44);
  expect(phone.hits, 'touches 20 px above and below land on the trigger').toEqual([true, true]);
  expect(result.phone.overflow).toBe(0);
}

test('windowMenuHasAFortyFourTouchArea', windowMenuHasAFortyFourTouchArea, 60_000);
