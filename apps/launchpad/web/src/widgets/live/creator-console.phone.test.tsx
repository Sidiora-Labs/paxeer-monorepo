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
import type { StreamOperation } from '@/core/clients/livestream-api';
import { CredentialPanel, CreatorConsoleView } from './creator-console';
import { RankedRow } from './ranked-row';
import { actionAvailability, timelineSteps, type CreatorStream } from './use-creator-stream';
import type { LiveDirectoryEntry } from './use-live-directory';

/** The class attribute as written in the source: the server markup escapes `&` and quotes. */
const decodeClass = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');

// Rendering to static markup makes no request; the origin is a closed loopback port all the same.
process.env.NEXT_PUBLIC_LIVESTREAM_API_URL = 'http://127.0.0.1:9';
const { HeroCarousel } = await import('./hero-carousel');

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

/** Each control keeps its drawn size and its line on a phone, and takes a 44 px touch area instead. */
function expectInlineControlsKeepTheirLine(result: Awaited<ReturnType<typeof measure>>, probes: Probe[]) {
  if (process.env.INLINE_CONTROL_REPORT) probes.forEach(({ control }, index) => {
    const phone = result.phone.values[index];
    const desktop = result.desktop.values[index];
    console.info(`line ${control}: phone ${phone?.line}x${phone?.lineWidth} desktop ${desktop?.line}x${desktop?.lineWidth} drawn ${phone?.drawn.join('x')}`);
  });
  probes.forEach(({ control, compare = 'height' }, index) => {
    const phone = result.phone.values[index];
    const desktop = result.desktop.values[index];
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


const pool = `0x${'a'.repeat(40)}`;
const uuid = '11111111-1111-4111-8111-111111111111';

function readyStream(): CreatorStream {
  const operation: StreamOperation = { operationId: uuid, streamId: uuid, status: 'ready', revision: '3', retryAt: null };
  return {
    signedIn: true, authenticating: false, authError: null, authenticate: async () => {}, walletReady: true, accessToken: 'token',
    operation, publicStream: null, liveSince: null, replacing: false, discovering: false, pending: null, error: null, credential: null,
    title: 'Launch night', setTitle: () => {}, privatePlayback: false, setPrivatePlayback: () => {},
    availability: actionAvailability(operation, false), timeline: timelineSteps('ready'),
    run: async () => {}, hideCredential: () => {}, dismissError: () => {},
  };
}

function heroEntry(n: number): LiveDirectoryEntry {
  const pad = (value: string) => `0x${value.repeat(40)}`;
  return {
    stream: { id: `1111111${n}-1111-4111-8111-11111111111${n}`, poolAddress: pad(String(n)), creatorWallet: pad(String(n)), title: `Broadcast ${n}`, playbackUrl: null, status: 'live', isLive: true, viewerCount: 16 },
    poolAddress: pad(String(n)), creatorWallet: pad(String(n)), tokenAddress: pad('abcdef'[n - 1]), name: `Coin ${n}`, symbol: `C${n}`, imageUrl: null,
    thumbnailUrl: null, viewerCount: 16, viewerQuality: 'verified', mcapRaw: '297000000000', mcapQuality: 'verified', metadata: null,
  } as unknown as LiveDirectoryEntry;
}

/** Gaps between the drawn page dots of the hero, left to right, at a phone width. */
async function heroDotGaps() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const full = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <HeroCarousel entries={[1, 2, 3, 4, 5, 6].map(heroEntry)} creatorLabel={wallet => wallet.slice(2, 10)} />
    </QueryClientProvider>
  );
  const holder = document.createElement('div');
  holder.innerHTML = full;
  const dots = holder.querySelector('[data-live-hero-dots]')!.outerHTML;
  const classes = new Set<string>();
  for (const match of dots.matchAll(/class="([^"]*)"/g)) for (const name of decodeClass(match[1]).split(/\s+/)) if (name) classes.add(name);
  const css = await compiledCss([...classes]);
  const page = await browser.newPage({ viewport: PHONE, isMobile: true, hasTouch: true });
  await page.setContent(`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><div style="width:358px;margin:64px 16px">${dots}</div></body></html>`);
  const result = await page.evaluate(() => {
    const marks = [...document.querySelectorAll('[data-live-hero-dots] button > span')].map(mark => mark.getBoundingClientRect());
    const buttons = [...document.querySelectorAll<HTMLElement>('[data-live-hero-dots] button')];
    // Each tile is 44 px tall, and a touch on a dot, or 20 px above or below it, reaches that dot's own button.
    const areas = buttons.map(button => Math.round(button.getBoundingClientRect().height));
    const own = buttons.map((button, index) => {
      const mark = marks[index];
      const cx = mark.left + mark.width / 2;
      const cy = mark.top + mark.height / 2;
      return [cy - 20, cy, cy + 20].every(y => document.elementFromPoint(cx, y)?.closest('button') === button);
    });
    return { gaps: marks.slice(1).map((mark, index) => Math.round((mark.left - marks[index].right) * 10) / 10), areas, own };
  });
  await page.close();
  return result;
}

/**
 * The creator's console on a phone: the server and key rows, the "Your stream" line with its action,
 * and the "Show all" link of a section header keep their line and take a 44 px touch area instead;
 * the hero's page dots sit 12 px apart from edge to edge, whatever dot is chosen.
 */
async function creatorConsoleRowsKeepTheirLine() {
  const markup = renderToStaticMarkup(
    <div className="flex flex-col gap-6">
      <CredentialPanel credential={{ streamKey: 'live_1234567890abcdef', ingestEndpoint: 'rtmps://ingest.example.org/live', visibilityUntil: '2999-01-01T00:00:00.000Z' }} onHide={() => undefined} />
      <CreatorConsoleView poolAddress={pool} stream={readyStream()} />
      <RankedRow sort="viewers" entries={[]} creatorLabel={wallet => wallet} placeholder />
    </div>
  );
  const probes = [
    { control: 'button[aria-label="Copy server"]', line: 'div' },
    { control: 'button[aria-label="Show key"]', line: 'div' },
    { control: 'button[aria-label="Copy stream key"]', line: 'div' },
    { control: 'form button[type="submit"]', line: 'div' },
    { control: '[data-live-row="viewers"] a', line: '[data-live-row="viewers"] > div' },
  ];
  const dots = await heroDotGaps();
  if (process.env.INLINE_CONTROL_REPORT) console.info(`hero dots: gaps ${dots.gaps.join(', ')} tile heights ${dots.areas.join(', ')} own ${dots.own.join(', ')}`);
  expectInlineControlsKeepTheirLine(await measure(markup, probes), probes);
  expect(dots.gaps).toEqual([12, 12, 12, 12, 12]);
  for (const area of dots.areas) expect(area).toBeGreaterThanOrEqual(44);
  expect(dots.own).toEqual([true, true, true, true, true, true]);
}

test('creatorConsoleRowsKeepTheirLine', creatorConsoleRowsKeepTheirLine, 60_000);
