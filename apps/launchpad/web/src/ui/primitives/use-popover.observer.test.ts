// @vitest-environment jsdom
import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import { act, createElement, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { useMounted, usePopoverPosition } from './use-popover';

beforeAll(() => {
  applySurfaceTestStyle();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** Observers the hook creates; the test delivers their notifications itself. */
const observers: FakeResizeObserver[] = [];
class FakeResizeObserver {
  targets = new Set<Element>();
  disconnected = false;
  constructor(readonly callback: ResizeObserverCallback) {
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.disconnected = true;
    this.targets.clear();
  }
  /** One delivery, as the engine does it: entries carry the box sizes it measured. */
  deliver(sizes: Array<[Element, number, number]>) {
    const entries = sizes.map(([target, width, height]) => ({
      target,
      contentRect: new DOMRect(0, 0, width, height),
      borderBoxSize: [{ inlineSize: width, blockSize: height }],
      contentBoxSize: [{ inlineSize: width, blockSize: height }],
      devicePixelContentBoxSize: [{ inlineSize: width, blockSize: height }],
    })) as unknown as ResizeObserverEntry[];
    this.callback(entries, this as unknown as ResizeObserver);
  }
}

const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;
const cleanups: Array<() => void> = [];
const live = () => observers.filter((observer) => !observer.disconnected);

function install() {
  const previous = {
    observer: globalThis.ResizeObserver,
    request: window.requestAnimationFrame,
    cancel: window.cancelAnimationFrame,
  };
  globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  window.requestAnimationFrame = (callback) => {
    nextFrame += 1;
    frames.set(nextFrame, callback);
    return nextFrame;
  };
  window.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  cleanups.push(() => {
    globalThis.ResizeObserver = previous.observer;
    window.requestAnimationFrame = previous.request;
    window.cancelAnimationFrame = previous.cancel;
    frames.clear();
    observers.length = 0;
  });
}

function runFrames() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(performance.now());
  });
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

let anchorReads = 0;
class CountingAnchor extends HTMLElement {
  getBoundingClientRect() {
    anchorReads += 1;
    return new DOMRect(100, 100, 32, 24);
  }
}
class SizedLayer extends HTMLElement {
  get offsetWidth() {
    return Number(this.getAttribute('data-width'));
  }
  get offsetHeight() {
    return Number(this.getAttribute('data-height'));
  }
}
customElements.define('observer-popover-anchor', CountingAnchor);
customElements.define('observer-popover-layer', SizedLayer);

function Fixture({ width }: { width: number }) {
  const anchorRef = useRef<HTMLElement | null>(null);
  const layerRef = useRef<HTMLElement | null>(null);
  const mounted = useMounted();
  const position = usePopoverPosition(anchorRef, layerRef, true, 'center');
  return createElement(
    'div',
    null,
    createElement('observer-popover-anchor', { ref: anchorRef }),
    mounted && position
      ? createPortal(
          createElement('observer-popover-layer', {
            ref: layerRef,
            'data-width': width,
            'data-height': 40,
            style: { position: 'fixed', top: position.top, left: position.left },
          }),
          document.body
        )
      : null
  );
}

function popoverMeasuresOutsideTheObserverCallback() {
  install();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(createElement(Fixture, { width: 120 })));
  runFrames();
  const layer = document.querySelector<HTMLElement>('observer-popover-layer')!;
  const anchor = document.querySelector<HTMLElement>('observer-popover-anchor')!;
  expect(layer).not.toBeNull();
  // 100 + 16 - 60: centred on the anchor.
  expect(layer.style.left).toBe('56px');
  const observer = live().at(-1)!;
  expect(observer.targets.has(layer)).toBe(true);

  // The engine's first delivery reports the size the layout effect already measured.
  observer.deliver([[layer, 120, 40], [anchor, 32, 24]]);
  runFrames();
  const settledObservers = observers.length;

  // A grown layer: nothing is measured or committed inside the callback itself.
  layer.setAttribute('data-width', '200');
  let reads = anchorReads;
  observer.deliver([[layer, 200, 40]]);
  expect(anchorReads).toBe(reads);
  expect(layer.style.left).toBe('56px');
  expect(frames.size).toBe(1);
  runFrames();
  expect(anchorReads).toBeGreaterThan(reads);
  expect(layer.style.left).toBe('16px');

  // A delivery whose sizes did not change measures nothing, in the callback or after it.
  reads = anchorReads;
  observer.deliver([[layer, 200, 40]]);
  expect(frames.size).toBe(0);
  runFrames();
  expect(anchorReads).toBe(reads);

  // Re-rendering the open layer neither replaces the observer nor feeds it a fresh first delivery.
  expect(observers.length).toBe(settledObservers);
  expect(live()).toHaveLength(1);
}

test(popoverMeasuresOutsideTheObserverCallback.name, popoverMeasuresOutsideTheObserverCallback);
