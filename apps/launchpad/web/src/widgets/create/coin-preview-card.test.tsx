import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium } from 'playwright';
import { expect, test } from 'vitest';
import { CoinCard } from '@/ui/primitives';
import { CoinPreviewCard } from './coin-preview-card';
import { CreateFormFields, DESCRIPTION_MAX_CHARS } from './create-form-fields';
import type { CreationDraftV2 } from './creation-storage';

async function coinPreviewDescriptionWrapsFullyAtDoubleTextSize() {
  const descriptions = [
    'A coin for science.',
    'A community coin for science and discovery. '.repeat(40),
    'S'.repeat(DESCRIPTION_MAX_CHARS),
  ];
  const draft: CreationDraftV2 = {
    draftId: 'preview', version: 2, creator: '0x1234567890abcdef1234567890abcdef12345678', chainId: 125,
    name: 'Science Inu', symbol: 'SCINU', description: descriptions[0], tags: [], socialLinks: [],
    uploadRefs: [], firstBuyRaw: '0', opticalSelection: 'standard', feeStrategy: 0, updatedAt: Date.now(),
  };
  const previews = descriptions.map(description => renderToStaticMarkup(
    <div data-create-text>
      <aside className="min-w-0 shrink-0 lg:w-56 2xl:w-60">
        <CoinPreviewCard
          name="Science Inu"
          symbol="SCINU"
          description={description}
          image={null}
          strategy={3}
          socialLinks={['https://example.org']}
        />
      </aside>
      <CreateFormFields
        draft={{ ...draft, description }} errors={{}} locked={false}
        onEdit={() => {}} registeredOpticals={[]} registry={{ state: 'ready' }} opticalReason={() => null}
      />
    </div>,
  ));
  const require = createRequire(import.meta.url);
  const nodeEntry = createRequire(require.resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = await import(pathToFileURL(nodeEntry).href) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }):
      Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), {
    base: appDirectory,
    onDependency() {},
  });
  const candidates = [...previews.join('').matchAll(/class="([^"]+)"/g)]
    .flatMap(match => match[1].replaceAll('&#x27;', "'").replaceAll('&amp;', '&').split(/\s+/));
  const css = compiler.build(candidates) + readFileSync(join(process.cwd(), 'src/widgets/create/create-text.css'), 'utf8');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const scheme of ['light', 'dark'] as const) {
        for (const [index, preview] of previews.entries()) {
          await page.setContent(`<!doctype html><html data-color-mode="${scheme}"><head><style>${css}</style></head><body>${preview}</body></html>`);
          const heights: number[] = [];
          for (const scale of [1, 2]) {
            if (scale === 2) {
              await page.evaluate(() => {
                const sizes = [...document.querySelectorAll<HTMLElement>('body, body *')]
                  .map(element => [element, getComputedStyle(element).fontSize] as const);
                for (const [element, size] of sizes) {
                  element.style.setProperty('font-size', `${parseFloat(size) * 2}px`, 'important');
                }
              });
            }
            const layout = await page.evaluate(() => {
              const description = document.querySelector<HTMLElement>('article .line-clamp-2')!;
              const card = description.closest('article')!;
              const text = document.createRange();
              text.selectNodeContents(description);
              const bounds = description.getBoundingClientRect();
              const cardBounds = card.getBoundingClientRect();
              const following = description.nextElementSibling!.getBoundingClientRect();
              const inputStyle = getComputedStyle(document.querySelector('textarea')!);
              return {
                text: description.textContent,
                fontSize: parseFloat(getComputedStyle(description).fontSize),
                lineHeight: parseFloat(getComputedStyle(description).lineHeight),
                inputFontSize: parseFloat(inputStyle.fontSize),
                inputLineHeight: parseFloat(inputStyle.lineHeight),
                height: cardBounds.height,
                visibleHeight: description.clientHeight,
                contentHeight: description.scrollHeight,
                visibleWidth: description.clientWidth,
                contentWidth: description.scrollWidth,
                textInside: [...text.getClientRects()].every(rect =>
                  rect.top >= bounds.top && rect.bottom <= bounds.bottom &&
                  rect.left >= bounds.left && rect.right <= bounds.right),
                descriptionInside: bounds.top >= cardBounds.top && bounds.bottom <= cardBounds.bottom,
                followingBelow: following.top >= bounds.bottom,
                pageWidth: document.documentElement.getBoundingClientRect().width,
                contentPageWidth: document.documentElement.scrollWidth,
              };
            });
            expect(layout.text).toBe(descriptions[index].trim());
            expect(layout.fontSize).toBe(13 * scale);
            expect(layout.lineHeight).toBe(18 * scale);
            expect(layout.inputFontSize).toBe(14 * scale);
            expect(layout.inputLineHeight).toBe(20 * scale);
            expect(layout.contentHeight).toBe(layout.visibleHeight);
            expect(layout.contentWidth).toBe(layout.visibleWidth);
            expect(layout.textInside).toBe(true);
            expect(layout.descriptionInside).toBe(true);
            expect(layout.followingBelow).toBe(true);
            expect(layout.contentPageWidth).toBe(layout.pageWidth);
            heights.push(layout.height);
          }
          expect(heights[1]).toBeGreaterThan(heights[0]);
        }
      }
    }
  } finally {
    await browser.close();
  }
}

test(coinPreviewDescriptionWrapsFullyAtDoubleTextSize.name, coinPreviewDescriptionWrapsFullyAtDoubleTextSize, 60_000);

/** Utilities the markup uses, compiled the way the app does, with the create text rules after them. */
async function compiledCss(markup: string): Promise<string> {
  const require = createRequire(import.meta.url);
  const nodeEntry = createRequire(require.resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = await import(pathToFileURL(nodeEntry).href) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }):
      Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), { base: appDirectory, onDependency() {} });
  const candidates = [...markup.matchAll(/class="([^"]+)"/g)]
    .flatMap(match => match[1].replaceAll('&#x27;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&').split(/\s+/));
  return compiler.build(candidates) + readFileSync(join(process.cwd(), 'src/widgets/create/create-text.css'), 'utf8');
}

async function createPreviewShowsNoPlaceholderDashes() {
  // The coin does not exist yet: no age after the ticker and no change at the end of the market cap row.
  const preview = renderToStaticMarkup(
    <CoinPreviewCard name="Science Inu" symbol="SCINU" description="A coin for science." image={null} strategy={3} socialLinks={[]} />,
  );
  // The same card elsewhere keeps its placeholders for a coin without figures.
  const listed = renderToStaticMarkup(
    <CoinCard image={null} name="Science Inu" symbol="SCINU" mcapRaw={null} percentChange={null} createdAt={null} href="/coin/x" />,
  );
  const css = await compiledCss(preview + listed);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    const dashes = async (markup: string) => {
      await page.setContent(`<!doctype html><html data-color-mode="dark"><head><style>${css}</style></head><body><div class="w-56">${markup}</div></body></html>`);
      return page.evaluate(() => {
        const card = document.querySelector('article')!;
        const shown = [...card.querySelectorAll<HTMLElement>('*')]
          .filter(element => element.textContent?.trim() === '—' && element.children.length === 0 && element.checkVisibility());
        return shown.map(element => {
          if (element.parentElement?.textContent?.includes('$SCINU')) return 'age';
          if (element.previousElementSibling?.textContent === 'Market cap') return 'market cap';
          if (element.closest('div')?.parentElement?.firstElementChild?.textContent?.startsWith('Market cap')) return 'change';
          return element.outerHTML;
        });
      });
    };
    expect(await dashes(preview)).toEqual(['market cap']);
    expect(await dashes(listed)).toEqual(['age', 'market cap', 'change']);
    // The footnote explains the market cap; the card keeps its name, ticker and rows.
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${preview}</body></html>`);
    const previewText = await page.evaluate(() => document.body.innerText);
    for (const words of ['Science Inu', '$SCINU', 'Market cap', 'Rewards to', 'Paired with', 'Rules', 'Market cap shows up after the first trade']) {
      expect(previewText).toContain(words);
    }
  } finally {
    await browser.close();
  }
}

test(createPreviewShowsNoPlaceholderDashes.name, createPreviewShowsNoPlaceholderDashes, 60_000);

test('createPreviewOmitsEmptyFiguresInMarkup', () => {
  const doc = new JSDOM(
    renderToStaticMarkup(
      <CoinPreviewCard name="Science Inu" symbol="SCINU" description="A coin for science." image={null} strategy={3} socialLinks={[]} />,
    ),
  ).window.document;
  // The coin does not exist yet: its age and change are not in the markup at all, not merely hidden.
  expect(doc.querySelector('[aria-label="No change yet"]')).toBeNull();
  const ticker = [...doc.querySelectorAll('article span')].find(span => span.textContent === '$SCINU');
  expect(ticker).toBeTruthy();
  expect([...ticker!.parentElement!.children].filter(element => element !== ticker)).toEqual([]);
  expect(doc.querySelector('article time')).toBeNull();
  // The only dash left is the market cap value.
  const dashes = [...doc.querySelectorAll('article *')].filter(element => element.children.length === 0 && element.textContent?.trim() === '—');
  expect(dashes).toHaveLength(1);
  expect(dashes[0].previousElementSibling?.textContent).toBe('Market cap');
  // The preview does not reach into the card's markup to hide them.
  const source = readFileSync(join(process.cwd(), 'src/widgets/create/coin-preview-card.tsx'), 'utf8');
  expect(source).not.toContain('[&_span.whitespace-nowrap]:hidden');
  expect(source).not.toContain("[&_[aria-label='No_change_yet']]:hidden");
});
