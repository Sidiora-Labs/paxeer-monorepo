// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { compile } from 'tailwindcss';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Pool, Token, Trade, Watermark } from './market-presentation';
import { MarketTradeFeed } from './market-trade-feed';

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

const address = '0x' + '1'.repeat(40);
const position = { chainId: '125' as const, height: '20', transactionIndex: '1', logIndex: '0', transactionHash: '0x' + '2'.repeat(64), blockHash: '0x' + '3'.repeat(64) };
const watermark: Watermark = { chainId: '125', height: '20', blockHash: position.blockHash, projectionRevision: '1', integrity: 'healthy', observedAt: '2026-01-01T00:00:00.000Z' };
const token: Token = { address, decimals: 3, decimalsQuality: 'verified', totalSupplyRaw: '123456', supplyQuality: 'verified', name: 'Paxe', symbol: 'PAXE', metadataRevision: '1', logoAssetId: null, sourcePosition: position };
const pool: Pool = { chainId: '125', poolAddress: address, tokenAddress: address, creator: address, quoteAssetAddress: address, quoteAssetDecimals: 6, feeBps: 1, createdPosition: position, realUsdlBalanceRaw: '1234567', virtualUsdlReserveRaw: '999999999', effectivePricingUsdlReserveRaw: '1001234566', tokenReserveRaw: '3' };
const trade: Trade = { ammInputAfterFeeRaw: null, codeEpoch: '1', emittingContract: address, eventId: 'event-1', feeAssetAddress: address, feeAssetDecimals: 6, feeDisposition: 'distributed_usdl', feeRaw: '0', inputDerivationQuality: 'legacy_unavailable', paidInputRaw: null, poolAddress: address, position, pricedInputRaw: null, recipient: null, recipientAttribution: 'unavailable', recipientEvidenceRefs: [], sender: address, side: 'buy', tokenAmountRaw: '2000', usdlAmountRaw: '3000000' };

/** Trade rows: the transaction link in the last cell of a row between two others. */
async function marketTradeFeedInlineControlKeepsItsLine() {
  const markup = renderToStaticMarkup(
    <MarketTradeFeed pool={pool} token={token} rows={[1, 2, 3].map(logIndex => ({ ...trade, eventId: `event-${logIndex}`, position: { ...position, logIndex: String(logIndex) } }))} watermark={watermark} contiguous={false} explorerOrigin="https://example.org" />
  );
  const probes = [{ control: 'tbody tr:nth-child(2) a[href*="/tx/"]', line: 'tr' }];
  expectInlineControlsKeepTheirLine(await measure(markup, probes), probes);
}

test('marketTradeFeedInlineControlKeepsItsLine', marketTradeFeedInlineControlKeepsItsLine, 60_000);
