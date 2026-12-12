import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

const PHONE = { width: 390, height: 844 };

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

async function phonePage(markup: string): Promise<Page> {
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${markup}</body></html>`);
  return page;
}

/** One element of every selector kind the phone touch-target rule lists; `{keep}` marks where the opt-out goes. */
const kinds: Array<[string, string]> = [
  ['button', '<button type="button" data-probe {keep}>x</button>'],
  ["[role='button']", '<span role="button" data-probe {keep}>x</span>'],
  ['summary', '<details><summary data-probe {keep}>x</summary></details>'],
  ['select', '<select data-probe {keep}><option>x</option></select>'],
  ['input', '<input data-probe {keep}>'],
  ['textarea', '<textarea rows="1" data-probe {keep}></textarea>'],
  ["[role='tab']", '<span role="tab" data-probe {keep}>x</span>'],
  ["[role='menuitem']", '<span role="menuitem" data-probe {keep}>x</span>'],
  ["[role='menuitemradio']", '<span role="menuitemradio" data-probe {keep}>x</span>'],
  ['nav a', '<nav><a data-probe {keep}>x</a></nav>'],
  ['ticker a', '<section aria-label="Market ticker"><a data-probe {keep}>x</a></section>'],
  ['a[href]', '<a href="#x" data-probe {keep}>x</a>'],
  ["[tabindex='0']", '<span tabindex="0" data-probe {keep}>x</span>'],
];

async function minimumSizes(page: Page, group: string) {
  return page.evaluate(id =>
    [...document.querySelectorAll<HTMLElement>(`#${id} [data-probe]`)].map(node => {
      const style = getComputedStyle(node);
      return { height: style.minHeight, width: style.minWidth };
    }), group
  );
}

async function touchRuleHonoursTheOptOutOnEverySelector() {
  const markup = (keep: string) => kinds.map(([, html]) => `<div>${html.replace('{keep}', keep)}</div>`).join('');
  const page = await phonePage(`<div id="kept">${markup('data-keeps-size')}</div><div id="sized">${markup('')}</div>`);
  const kept = await minimumSizes(page, 'kept');
  const sized = await minimumSizes(page, 'sized');
  await page.close();
  expect(kept).toHaveLength(kinds.length);
  kinds.forEach(([kind], index) => {
    expect(sized[index], `${kind} without the opt-out`).toEqual({ height: '44px', width: '44px' });
    expect(kept[index].height, `${kind} with the opt-out`).not.toBe('44px');
    expect(kept[index].width, `${kind} with the opt-out`).not.toBe('44px');
  });
}

const icon = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14"></svg>';
const control = (id: string, extra = '') =>
  `<button id="${id}" type="button" aria-label="Copy" data-keeps-size class="sl-hit-area inline-flex size-4 items-center justify-center rounded-sm ${extra}">${icon}</button>`;

async function hitAreaIsFortyFourWithoutChangingLayout() {
  const page = await phonePage(`
    <main class="px-4 py-4">
      <p id="plain" class="flex items-center gap-2 text-xs"><span>0x1234…5678</span></p>
      <p id="line" class="flex items-center gap-2 text-xs"><span>0x1234…5678</span>${control('ctl')}</p>
      <p id="edge" class="flex justify-end">${control('end')}</p>
      <div id="scroller" class="overflow-x-auto"><div class="flex justify-end">${control('clamped')}</div></div>
    </main>`);
  const result = await page.evaluate(() => {
    const box = (id: string) => document.getElementById(id)!.getBoundingClientRect();
    const ctl = document.getElementById('ctl')!;
    const rect = ctl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const after = getComputedStyle(ctl, '::after');
    const hit = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('button') === ctl;
    const scroller = document.getElementById('scroller')!;
    return {
      plain: box('plain').height,
      line: box('line').height,
      drawn: [rect.width, rect.height],
      area: [after.width, after.height, after.position, after.backgroundColor, after.outlineStyle],
      hits: [hit(cx + 20, cy), hit(cx - 20, cy), hit(cx, cy + 20), hit(cx, cy - 20)],
      outside: hit(cx + 30, cy),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scrollerOverflow: scroller.scrollWidth - scroller.clientWidth,
    };
  });
  // The control keeps its drawing and the line keeps its height.
  expect(result.drawn).toEqual([16, 16]);
  expect(result.line).toBe(result.plain);
  // A transparent, positioned 44x44 area centred on it takes the touches.
  expect(result.area).toEqual(['44px', '44px', 'absolute', 'rgba(0, 0, 0, 0)', 'none']);
  expect(result.hits).toEqual([true, true, true, true]);
  expect(result.outside).toBe(false);
  // Neither the page nor a horizontal scroll container gains a scrollbar.
  expect(result.pageOverflow).toBe(0);
  expect(result.scrollerOverflow).toBe(0);
  // The keyboard ring stays on the control itself.
  await page.focus('#ctl');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const ring = await page.evaluate(() => {
    const ctl = document.getElementById('ctl')!;
    return { focused: document.activeElement === ctl, own: getComputedStyle(ctl).outlineStyle, area: getComputedStyle(ctl, '::after').outlineStyle };
  });
  await page.close();
  expect(ring).toEqual({ focused: true, own: 'solid', area: 'none' });
}

test('touchRuleHonoursTheOptOutOnEverySelector', touchRuleHonoursTheOptOutOnEverySelector, 60_000);
test('hitAreaIsFortyFourWithoutChangingLayout', hitAreaIsFortyFourWithoutChangingLayout, 60_000);
