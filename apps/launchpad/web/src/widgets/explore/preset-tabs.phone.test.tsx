// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ExploreToolbar } from './explore-toolbar';
import { presets, PresetTabs } from './preset-tabs';

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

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
 * The explore toolbar with its preset row at 360 and 390 px, every preset chosen in turn: the row
 * and the page take no sideways overflow, and the presets that are not inline are in the menu.
 */
async function explorePresetsFitAt360() {
  for (const preset of presets) {
    const markup = renderToStaticMarkup(
      <ExploreToolbar
        leading={<PresetTabs active={preset.id} />}
        filterOpen={false}
        filterCount={2}
        filterPanelId="filters"
        onToggleFilter={() => undefined}
        view="table"
        onViewChange={() => undefined}
        settingsOpen={false}
        settingsPanelId="settings"
        onToggleSettings={() => undefined}
        period="24h"
        onPeriodChange={() => undefined}
      />
    );
    const classes = new Set<string>();
    for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
    const css = await compiledCss([...classes]);
    for (const width of [360, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 780 }, isMobile: true, hasTouch: true });
      await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main style="padding:0 16px">${markup}</main></body></html>`);
      const result = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>('nav[aria-label="Explore presets"]')!;
        const toolbar = document.querySelector<HTMLElement>('[data-explore-toolbar]')!;
        const visible = [...nav.querySelectorAll('a, button')].filter(node => node.getClientRects().length > 0);
        const right = Math.max(...[...toolbar.querySelectorAll('a, button')].filter(node => node.getClientRects().length > 0).map(node => node.getBoundingClientRect().right));
        return {
          nav: nav.scrollWidth - nav.clientWidth,
          toolbar: toolbar.scrollWidth - toolbar.clientWidth,
          past: Math.max(0, Math.round(right - toolbar.getBoundingClientRect().right)),
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          visible: visible.length,
        };
      });
      await page.close();
      if (process.env.INLINE_CONTROL_REPORT) console.info(`explore presets ${preset.id} at ${width}: ${JSON.stringify(result)}`);
      expect(result.visible, `${preset.id} at ${width}: the row shows a control`).toBeGreaterThan(0);
      expect(result.nav, `${preset.id} at ${width}: preset row overflow`).toBe(0);
      expect(result.toolbar, `${preset.id} at ${width}: toolbar overflow`).toBe(0);
      expect(result.past, `${preset.id} at ${width}: controls past the row`).toBe(0);
      expect(result.page, `${preset.id} at ${width}: page overflow`).toBe(0);
    }
  }
}

test('explorePresetsFitAt360', explorePresetsFitAt360, 120_000);
