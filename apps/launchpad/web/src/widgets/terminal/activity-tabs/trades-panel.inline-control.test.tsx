// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Trade } from '@/page-modules/token/market-presentation';
import { FillsTable } from './trades-panel';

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
  for (const match of markup.matchAll(/class="([^"]*)"/g)) for (const name of match[1].split(/\s+/)) if (name) classes.add(name);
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

/** Each control keeps its drawn size and its line on a phone, and takes a 44 px touch area instead. */
function expectInlineControlsKeepTheirLine(result: Awaited<ReturnType<typeof measure>>, probes: Probe[]) {
  probes.forEach(({ control, compare = 'height' }, index) => {
    const phone = result.phone.values[index];
    const desktop = result.desktop.values[index];
    if (process.env.INLINE_CONTROL_REPORT) console.info(`line ${control}: phone ${phone?.line}x${phone?.lineWidth} desktop ${desktop?.line}x${desktop?.lineWidth} drawn ${phone?.drawn.join('x')}`);
    expect(phone, `${control} renders`).not.toBeNull();
    expect(phone!.optOut, `${control} carries the opt-out`).toBe(true);
    expect(phone!.drawn, `${control} keeps its drawn size`).toEqual(desktop!.drawn);
    expect(phone!.drawn[1], `${control} is a small control`).toBeLessThan(44);
    if (compare === 'width') expect(phone!.lineWidth, `${control} leaves the text its room`).toBe(desktop!.lineWidth);
    else expect(phone!.line, `${control} keeps its line`).toBe(desktop!.line);
    expect(phone!.area[0], `${control} touch width`).toBeGreaterThanOrEqual(44);
    expect(phone!.area[1], `${control} touch height`).toBeGreaterThanOrEqual(44);
    expect(phone!.hits, `${control} touch area`).toEqual([true, true]);
  });
  expect(result.phone.overflow).toBe(0);
}

const pool = '0x' + '33'.repeat(20);
const token = '0x' + '11'.repeat(20);
const fillAt = (height: number): Trade => ({
  ammInputAfterFeeRaw: null, codeEpoch: 'v1', emittingContract: pool, eventId: `ev-${height}`, feeAssetAddress: token, feeAssetDecimals: 6,
  feeDisposition: 'distributed_usdl', feeRaw: '0', inputDerivationQuality: 'exact', paidInputRaw: null, poolAddress: pool,
  position: { blockHash: '0x' + '7'.repeat(64), chainId: '125', height: String(height), logIndex: '0', transactionHash: '0x' + height.toString(16).padStart(64, '0'), transactionIndex: '0' },
  pricedInputRaw: null, recipient: null, recipientAttribution: 'unavailable', recipientEvidenceRefs: [], sender: '0x' + 'b2'.repeat(20), side: 'buy', tokenAmountRaw: '2500000000', usdlAmountRaw: '1250000',
});

/** Fills rows: the transaction link in the last cell of a row between two others. */
async function fillsTableInlineControlKeepsItsLine() {
  const markup = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <FillsTable rows={[fillAt(102), fillAt(101), fillAt(100)]} token={{ decimals: 6, decimalsQuality: 'verified' }} filter="all" wallets={{ mine: null, dev: null }} contiguous />
    </QueryClientProvider>
  );
  const probes = [{ control: 'tbody tr:nth-child(2) a[href*="/tx/"]', line: 'tr' }];
  expectInlineControlsKeepTheirLine(await measure(markup, probes), probes);
}

test('fillsTableInlineControlKeepsItsLine', fillsTableInlineControlKeepsItsLine, 60_000);
