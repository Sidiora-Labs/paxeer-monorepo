// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installNavigationHistory } from './history-context';

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState({ __NA: true }, '', '/explore?tab=new');
  stop = installNavigationHistory();
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function scrollTo(y: number) {
  vi.stubGlobal('scrollY', y);
  window.dispatchEvent(new Event('scroll'));
}

test('a flick and rapid navigation leave the shared history write budget to the router', () => {
  const writes = vi.spyOn(history, 'replaceState');
  for (let i = 1; i <= 180; i++) {
    scrollTo(i);
    vi.advanceTimersByTime(16);
  }
  expect(writes).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(history.state).toMatchObject({
    __NA: true,
    kindleFoundationV1: { selectedTab: 'new', returnContext: { scrollY: 180 } },
  });
  for (let i = 0; i < 100; i++) {
    document.body.click();
    window.dispatchEvent(new Event('kindle:navigation-complete'));
  }
  expect(writes).toHaveBeenCalledTimes(1);
});

test('a link tap during a flick saves the last position on the departing entry only', () => {
  const link = document.createElement('a');
  link.href = '/';
  link.innerHTML = '<span>Home</span>';
  link.onclick = event => event.preventDefault();
  document.body.append(link);
  scrollTo(234);
  link.querySelector('span')!.click();
  expect(history.state.kindleFoundationV1.returnContext.scrollY).toBe(234);
  history.pushState({ __NA: true }, '', '/');
  vi.runAllTimers();
  expect(history.state).toEqual({ __NA: true });
});

test('late scroll saves are cancelled on traversal, navigation and unmount', () => {
  const writes = vi.spyOn(history, 'replaceState');
  scrollTo(400);
  window.dispatchEvent(new PopStateEvent('popstate'));
  vi.runAllTimers();
  scrollTo(500);
  window.dispatchEvent(new Event('kindle:navigation-complete'));
  vi.runAllTimers();
  scrollTo(600);
  stop();
  vi.runAllTimers();
  expect(writes).not.toHaveBeenCalled();
});
