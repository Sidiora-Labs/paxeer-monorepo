import { chromium } from 'playwright';
import { expect, it } from 'vitest';
import type { IChartingLibraryWidget } from '../../../public/charting_library/charting_library';

// Run against a local production page with a traded pool, two-colour history
// and verified supply. No hooks or globals are needed in the shipped app.
const url = process.env.COIN_CHART_TEST_URL;
type Probe = Window & {
  chartWidget?: IChartingLibraryWidget;
  preview?: { close: number; bars: number };
  handover?: { close: number; bars: number; continuous: boolean };
  blank?: boolean;
};

for (const width of [1440, 390]) {
  it.skipIf(!url)(`hands over candles and honors the last of ten rapid changes at ${width}px`, async () => {
    const target = new URL(url!);
    expect(['localhost', '127.0.0.1']).toContain(target.hostname);
    const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP mock.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost'] });
    try {
      const page = await browser.newPage({
        viewport: { width, height: width === 390 ? 844 : 900 },
        ignoreHTTPSErrors: true,
      });
      const exceptions: string[] = [];
      page.on('pageerror', error => exceptions.push(error.message));
      await page.goto(new URL('/', target).href);
      await page.getByRole('button', { name: 'I understand and agree' }).click();
      await page.getByRole('button', { name: 'Decline', exact: true }).click();
      const session = await page.context().newCDPSession(page);
      if (width === 390) await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.addInitScript(() => {
        if (window !== top) return;
        const probe = window as Probe;
        let library: unknown;
        Object.defineProperty(window, 'TradingView', {
          configurable: true,
          get: () => library,
          set(value: { widget?: new (...args: unknown[]) => IChartingLibraryWidget }) {
            library = value;
            if (!value.widget) return;
            value.widget = new Proxy(value.widget, {
              construct(Widget, args) {
                const widget = Reflect.construct(Widget, args) as IChartingLibraryWidget;
                probe.chartWidget = widget;
                return widget;
              },
            });
          },
        });
        function observe() {
          const preview = document.querySelector<SVGElement>('[data-opening-candles]');
          if (preview?.getBoundingClientRect().height && preview.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
            if (document.querySelector<HTMLElement>('[data-chart-toolbar]')?.innerText.includes('Loading')) probe.blank = true;
            probe.preview = { close: Number(preview.dataset.close), bars: preview.querySelectorAll('rect').length };
          } else if (probe.preview) {
            const host = document.querySelector<HTMLElement>('[data-chart-canvas]');
            const frame = host?.querySelector('iframe')?.contentDocument;
            const canvases = Array.from(frame?.querySelectorAll('canvas') ?? []);
            const drawn = canvases.some(canvas => {
              if (canvas.width < 150 || canvas.height < 100) return false;
              const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
              if (!pixels) return false;
              let up = 0, down = 0;
              for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i + 3] < 230) continue;
                if (pixels[i + 1] - pixels[i] > 45) up++;
                if (pixels[i] - pixels[i + 1] > 45) down++;
              }
              return up > 12 && down > 12;
            });
            probe.blank = !!probe.blank || !host || getComputedStyle(host).visibility !== 'visible' || !drawn;
            const chart = probe.chartWidget!.activeChart();
            const { from, to } = chart.getVisibleRange();
            void chart.exportData({ includeTime: true, includeSeries: true, includedStudies: [] }).then(({ data }) => {
              const bars = data.filter(row => row[0] >= from && row[0] <= to);
              probe.handover = {
                close: bars.at(-1)![4],
                bars: bars.length,
                continuous: bars.slice(1).every((bar, i) => bar[1] === bars[i][4]),
              };
            });
            return;
          }
          requestAnimationFrame(observe);
        }
        requestAnimationFrame(observe);
      });
      await page.goto(target.href, { waitUntil: 'commit' });
      await page.waitForFunction(() => !!(window as Probe).handover);
      const result = await page.evaluate(() => {
        const { preview, handover, blank } = window as Probe;
        return { preview, handover, blank };
      });
      expect(result.blank).toBe(false);
      expect(result.handover).toEqual({ ...result.preview, continuous: true });
      const legend = page.frameLocator('[data-chart-canvas] iframe');
      expect(await legend.locator('[data-name="legend-source-title"]').innerText()).toMatch(/.+\/USDL/);
      expect(await legend.locator('[data-name="legend-source-interval"]').innerText()).toContain('5');
      const elapsed = await page.evaluate(async () => {
        const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-chart-controls] button'));
        const start = performance.now();
        const changes = ['1m', 'MCap', '1h', 'Price', '4h', 'MCap', '5m', 'Price', '1h', 'MCap'];
        for (const [i, name] of changes.entries()) {
          await new Promise(resolve => setTimeout(resolve, start + i * 180 - performance.now()));
          buttons.find(button => button.textContent?.trim() === name)!.click();
        }
        return performance.now() - start;
      });
      expect(elapsed).toBeLessThan(2000);
      await page.waitForFunction(() => {
        const canvas = document.querySelector('[data-chart-canvas]');
        if (!canvas || getComputedStyle(canvas).visibility !== 'visible') return false;
        const chart = (window as Probe).chartWidget?.activeChart();
        return chart?.resolution() === '60' && chart.symbolExt()?.description.includes('MCap') && chart.dataReady();
      });
      await page.waitForTimeout(2200); // Let even the oldest in-flight response finish.
      const final = await page.evaluate(() => {
        const chart = (window as Probe).chartWidget!.activeChart();
        return { interval: chart.resolution(), name: chart.symbolExt()?.description, panes: chart.getPanes().length, studies: chart.getAllStudies().length };
      });
      expect(exceptions).toEqual([]);
      expect(final).toEqual({ interval: '60', name: expect.stringContaining('MCap'), panes: 1, studies: 0 });
      expect(await page.locator('[data-chart-surface] [data-state="error"], [data-chart-surface] [data-state="unavailable"]').count()).toBe(0);
    } finally {
      await browser.close();
    }
  }, 90000);
}
