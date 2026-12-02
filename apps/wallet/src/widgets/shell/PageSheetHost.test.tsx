// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contentHeight, useTopFrameHeight } from './PageSheetHost';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom lays nothing out: an element states its height through `data-h`.
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return Number(this.dataset.h ?? 0);
    },
  });
});
afterAll(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original);
});

const CONTENT = 300;
const GUTTERS = 32;

let root: Root | null = null;
let container: HTMLDivElement;
let measured: number | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  measured = null;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

/** A fitted sheet's top frame: content of 300 and a bottom padding that makes room for the band. */
function FittedSheet({ pinned, padding }: { pinned: number; padding: number }) {
  const sheet = useRef<HTMLDivElement | null>(null);
  measured = useTopFrameHeight(sheet, 'top', true, pinned);
  return (
    <div ref={sheet}>
      <div data-frame-id="top">
        <div data-shell-frame="" style={{ paddingBottom: `${padding}px` }}>
          <div data-h={String(CONTENT)} />
        </div>
      </div>
    </div>
  );
}

async function render(pinned: number, padding: number) {
  root ??= createRoot(container);
  await act(async () => root!.render(<FittedSheet pinned={pinned} padding={padding} />));
}

describe('fitted page sheet', () => {
  it('fitted_sheet_counts_a_pinned_band_that_reports_after_mount', async () => {
    await render(0, 0);
    expect(measured).toBe(CONTENT);
    const band = 64;
    await render(band, band + GUTTERS);
    expect(measured).toBe(CONTENT + band + GUTTERS);
  });

  it('fitted_sheet_measures_again_when_the_frame_padding_changes_alone', async () => {
    await render(0, 0);
    const frame = container.querySelector<HTMLElement>('[data-shell-frame]')!;
    await act(async () => {
      frame.style.paddingBottom = '120px';
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(measured).toBe(CONTENT + 120);
  });

  it('content_height_skips_children_out_of_flow', () => {
    const frame = document.createElement('div');
    frame.style.paddingTop = '10px';
    const inFlow = document.createElement('div');
    inFlow.dataset.h = '200';
    const fixed = document.createElement('div');
    fixed.dataset.h = '80';
    fixed.style.position = 'fixed';
    frame.append(inFlow, fixed);
    document.body.appendChild(frame);
    expect(contentHeight(frame)).toBe(210);
    frame.remove();
  });
});
