// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Carousel } from './media';
import { Welcome } from '../onboarding/Welcome';
import { OnboardingFrame } from '../onboarding/OnboardingFrame';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  document.documentElement.setAttribute('data-interface', 'phone');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function dimensions(region: HTMLDivElement, width = 412, gap = 0, rtl = false) {
  region.style.direction = rtl ? 'rtl' : 'ltr';
  region.style.columnGap = `${gap}px`;
  Object.defineProperty(region, 'clientWidth', { value: 412 });
  for (const slide of region.children)
    Object.defineProperty(slide, 'offsetWidth', { value: width });
  region.setPointerCapture = vi.fn();
  region.hasPointerCapture = vi.fn(() => true);
  region.releasePointerCapture = vi.fn();
  region.scrollTo = vi.fn((options?: ScrollToOptions | number) => {
    region.scrollLeft = typeof options === 'number' ? options : (options?.left ?? 0);
    region.dispatchEvent(new Event('scroll'));
  });
  return region;
}

function renderCarousel({ rtl = false, full = true, gap = 0 } = {}) {
  const changed = vi.fn();
  const clicked = vi.fn();
  act(() =>
    root.render(
      <Carousel label="Introduction" full={full} onIndexChange={changed}>
        <button onClick={clicked}>First slide</button>
        <button onClick={clicked}>Second slide</button>
        <button onClick={clicked}>Third slide</button>
      </Carousel>
    )
  );
  const region = dimensions(
    host.querySelector<HTMLDivElement>('[role="region"]')!,
    full ? 412 : 360,
    gap,
    rtl
  );
  return { region, changed, clicked };
}

function key(region: HTMLElement, value: string) {
  act(() =>
    region.dispatchEvent(
      new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
    )
  );
}

function pointer(
  region: HTMLElement,
  type: string,
  x: number,
  time: number,
  pointerType = 'mouse'
) {
  const event = new MouseEvent(type, { clientX: x, button: 0, bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: pointerType },
    timeStamp: { value: time + 1000 },
  });
  act(() => region.dispatchEvent(event));
}

test('one arrow press moves one page and reports the visible page, stopping at either end', () => {
  const { region, changed } = renderCarousel();
  expect(region.tabIndex).toBe(0);
  key(region, 'ArrowRight');
  expect(region.scrollLeft).toBe(412);
  expect(changed).toHaveBeenLastCalledWith(1);
  key(region, 'ArrowRight');
  key(region, 'ArrowRight');
  expect(region.scrollLeft).toBe(824);
  key(region, 'ArrowLeft');
  expect(region.scrollLeft).toBe(412);
  key(region, 'ArrowLeft');
  key(region, 'ArrowLeft');
  expect(region.scrollLeft).toBe(0);
});

test('Welcome delegates a single arrow press to the focusable carousel', async () => {
  await act(async () =>
    root.render(
      <Welcome
        embeddedAvailable
        configError={null}
        selfCustodyAvailable
        busy={false}
        error={null}
        onEmbedded={() => {}}
        onSelfCustody={() => {}}
      />
    )
  );
  const region = dimensions(host.querySelector<HTMLDivElement>('[role="region"]')!);
  region.scrollBy = vi.fn();
  key(region, 'ArrowRight');
  expect(region.scrollLeft).toBe(412);
  expect(region.scrollTo).toHaveBeenCalledTimes(1);
  expect(region.scrollBy).not.toHaveBeenCalled();
});

test('right-to-left reverses arrow paging and reports positive page indices', () => {
  const { region, changed } = renderCarousel({ rtl: true });
  key(region, 'ArrowLeft');
  expect(region.scrollLeft).toBe(-412);
  expect(changed).toHaveBeenLastCalledWith(1);
  key(region, 'ArrowLeft');
  expect(region.scrollLeft).toBe(-824);
  key(region, 'ArrowRight');
  expect(region.scrollLeft).toBe(-412);
});

test.each(['mouse', 'pen'])(
  '%s drag follows the pointer, pages once, and suppresses the following click',
  (pointerType) => {
    const { region, clicked, changed } = renderCarousel();
    pointer(region, 'pointerdown', 330, 0, pointerType);
    pointer(region, 'pointermove', 60, 400, pointerType);
    expect(region.scrollLeft).toBe(270);
    expect(region.style.scrollSnapType).toBe('none');
    pointer(region, 'pointerup', 60, 500, pointerType);
    expect(region.scrollLeft).toBe(412);
    expect(changed).toHaveBeenLastCalledWith(1);
    expect(region.style.scrollSnapType).toBe('');
    act(() => (region.firstElementChild as HTMLElement).click());
    expect(clicked).not.toHaveBeenCalled();
    pointer(region, 'pointerdown', 200, 600, pointerType);
    pointer(region, 'pointerup', 200, 610, pointerType);
    act(() => (region.firstElementChild as HTMLElement).click());
    expect(clicked).toHaveBeenCalledTimes(1);
  }
);

test('a short slow drag returns to the current page; a quick flick advances', () => {
  const { region } = renderCarousel();
  key(region, 'ArrowRight');
  pointer(region, 'pointerdown', 200, 0);
  pointer(region, 'pointermove', 160, 400);
  pointer(region, 'pointerup', 160, 500);
  expect(region.scrollLeft).toBe(412);
  pointer(region, 'pointerdown', 200, 600);
  pointer(region, 'pointermove', 160, 620);
  pointer(region, 'pointerup', 160, 640);
  expect(region.scrollLeft).toBe(824);
});

test('a reverse drag returns one page and cancellation restores the starting page', () => {
  const { region } = renderCarousel();
  key(region, 'ArrowRight');
  pointer(region, 'pointerdown', 60, 0);
  pointer(region, 'pointermove', 330, 400);
  pointer(region, 'pointerup', 330, 500);
  expect(region.scrollLeft).toBe(0);
  pointer(region, 'pointerdown', 330, 600);
  pointer(region, 'pointermove', 60, 700);
  pointer(region, 'pointercancel', 60, 800);
  expect(region.scrollLeft).toBe(0);
  expect(region.style.scrollSnapType).toBe('');
});

test('touch leaves scrolling and snapping to the browser', () => {
  const { region } = renderCarousel();
  pointer(region, 'pointerdown', 330, 0, 'touch');
  pointer(region, 'pointermove', 60, 100, 'touch');
  pointer(region, 'pointerup', 60, 200, 'touch');
  expect(region.scrollTo).not.toHaveBeenCalled();
  expect(region.setPointerCapture).not.toHaveBeenCalled();
  expect(region.style.scrollSnapType).toBe('');
});

test('card carousels include the responsive gap when paging and reporting their index', () => {
  const { region, changed } = renderCarousel({ full: false, gap: 16 });
  key(region, 'ArrowRight');
  expect(region.scrollLeft).toBe(376);
  expect(changed).toHaveBeenLastCalledWith(1);
});

test('the frame measures changing pinned content and the header above it', () => {
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  let height = 220;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    return {
      height: this.hasAttribute('data-pinned-actions') ? height : 0,
      top: this.tagName === 'MAIN' ? 52 : 0,
    } as DOMRect;
  });
  act(() =>
    root.render(
      <OnboardingFrame view="welcome" fixed pinned={<button>Continue</button>}>
        <p>Introduction</p>
      </OnboardingFrame>
    )
  );
  const frame = host.querySelector('main')!;
  const actions = host.querySelector<HTMLElement>('[data-pinned-actions]')!;
  actions.style.bottom = '16px';
  act(resize);
  expect(frame.style.getPropertyValue('--onboarding-pinned-height')).toBe('236px');
  expect(frame.style.getPropertyValue('--onboarding-frame-top')).toBe('52px');
  height = 340;
  act(resize);
  expect(frame.style.getPropertyValue('--onboarding-pinned-height')).toBe('356px');
  act(() => root.render(<p>Done</p>));
  expect(disconnect).toHaveBeenCalledOnce();
});
