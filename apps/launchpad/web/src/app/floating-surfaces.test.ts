import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';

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

/** A busy page under four floating surfaces, each with the classes its primitive puts on it. */
const busyRows = Array.from({ length: 40 }, (_, index) => `<li class="text-accent text-lg font-bold">Row ${index} 0x${'ab'.repeat(8)}</li>`).join('');
const surfaces: Array<[string, string]> = [
  ['sheet', '<dialog id="sheet" class="sl-native-dialog sl-sheet sl-floating max-md:fixed max-md:max-w-full max-md:rounded-t-[var(--sl-radius-sheet)] max-md:rounded-b-none"><p>Sheet</p></dialog>'],
  ['dialog', '<dialog id="dialog" class="sl-native-dialog flex-col rounded-md sl-floating"><p>Dialog</p></dialog>'],
  ['menu', '<div id="menu" role="menu" class="sl-popover absolute z-[var(--sl-z-dropdown)] rounded-md sl-floating p-1"><button type="button" role="menuitem">Reset</button></div>'],
  ['popover', '<div id="popover" popover="manual" class="sl-popover fixed rounded-md sl-floating p-3"><p>Settings</p></div>'],
];

async function floatingSurfacesAreOpaque() {
  const markup = `<ul>${busyRows}</ul>${surfaces.map(([, html]) => html).join('')}`;
  const classes = new Set<string>();
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ viewport });
    await page.setContent(`<!doctype html><html class="dark"><head><style>${css}</style></head><body class="bg-canvas">${markup}</body></html>`);
    const seen = await page.evaluate(() => {
      (document.getElementById('sheet') as HTMLDialogElement).showModal();
      (document.getElementById('dialog') as HTMLDialogElement).show();
      (document.getElementById('popover') as HTMLElement).showPopover();
      const probe = document.createElement('canvas').getContext('2d')!;
      const alpha = (color: string) => {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = color;
        probe.fillRect(0, 0, 1, 1);
        return probe.getImageData(0, 0, 1, 1).data[3] / 255;
      };
      return ['sheet', 'dialog', 'menu', 'popover'].map(id => {
        const style = getComputedStyle(document.getElementById(id)!);
        return {
          id,
          alpha: alpha(style.backgroundColor),
          backdrop: style.backdropFilter,
          webkitBackdrop: (style as unknown as Record<string, string>).webkitBackdropFilter ?? 'none',
          edge: style.borderTopWidth,
          shadow: style.boxShadow,
        };
      });
    });
    await page.close();
    for (const surface of seen) {
      const where = `${surface.id} at ${viewport.width}`;
      // Nothing of the page shows through: the surface is fully opaque and blurs nothing.
      expect(surface.alpha, where).toBe(1);
      expect(surface.backdrop, where).toBe('none');
      expect(surface.webkitBackdrop || 'none', where).toBe('none');
      // The hairline edge and the shadow token stay.
      expect(surface.edge, where).toBe('1px');
      expect(surface.shadow, where).not.toBe('none');
    }
  }
}
test(floatingSurfacesAreOpaque.name, floatingSurfacesAreOpaque, 60_000);
