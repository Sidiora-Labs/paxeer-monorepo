// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, test, vi } from 'vitest';
import { watchDecision } from '../widgets/shell/InterfaceWatch';
import {
  decideInterface,
  COARSE_POINTER_QUERY,
  INTERFACE_QUERY,
  INTERFACE_POINTER_ATTRIBUTE,
  interfaceBootstrapScript,
  platformFromUserAgent,
  readInterface,
  readPlatform,
  useInterface,
  writeInterfaceAttribute,
} from './interface';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const root = document.documentElement;

afterEach(() => {
  root.removeAttribute('data-interface');
  root.removeAttribute(INTERFACE_POINTER_ATTRIBUTE);
  root.removeAttribute('data-platform');
  root.removeAttribute('data-input');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function touch_pages_follow_the_query_across_width_changes() {
  root.setAttribute(INTERFACE_POINTER_ATTRIBUTE, 'coarse');
  for (const painted of ['phone', 'desktop'] as const) {
    root.setAttribute('data-interface', painted);
    for (const matches of [true, false, true]) {
      const wanted = decideInterface(matches);
      expect(wanted).toBe(matches ? 'phone' : 'desktop');
      expect(watchDecision({ painted, wanted, held: false })).toBe(
        painted === wanted ? 'stay' : 'switch'
      );
    }
  }
}

function fine_pointer_interface_changes_wait_for_a_flow_to_end() {
  root.setAttribute(INTERFACE_POINTER_ATTRIBUTE, 'fine');
  root.setAttribute('data-interface', 'desktop');
  const wanted = decideInterface(true);
  expect(wanted).toBe('phone');
  expect(watchDecision({ painted: 'desktop', wanted, held: true })).toBe('wait-hold');
  expect(watchDecision({ painted: 'desktop', wanted, held: false })).toBe('switch');
}

function platform_detection_includes_desktop_site_and_touch_signals() {
  expect(platformFromUserAgent('Mozilla/5.0 (X11; Linux x86_64)', 5)).toBe('android');
  expect(platformFromUserAgent('Mozilla/5.0 (X11; Linux x86_64)', 0, 'Android')).toBe('android');
  expect(platformFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 5)).toBe('ios');
  expect(platformFromUserAgent('Mozilla/5.0 (iPad; CPU OS 18_0)', 5)).toBe('ios');
  expect(platformFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 5)).toBe('ios');
  expect(platformFromUserAgent('Mozilla/5.0 (X11; Linux x86_64)', 0, 'Linux')).toBe('ios');
}

function platform_bootstrap_and_attribute_fallback_use_the_same_detection() {
  new Function(interfaceBootstrapScript())();
  const painted = readPlatform();
  root.removeAttribute('data-platform');
  expect(readPlatform()).toBe(painted);
  expect(interfaceBootstrapScript()).toContain(platformFromUserAgent.toString());
}

test(
  touch_pages_follow_the_query_across_width_changes,
  touch_pages_follow_the_query_across_width_changes
);
test(
  fine_pointer_interface_changes_wait_for_a_flow_to_end,
  fine_pointer_interface_changes_wait_for_a_flow_to_end
);
test(
  platform_detection_includes_desktop_site_and_touch_signals,
  platform_detection_includes_desktop_site_and_touch_signals
);
test(
  platform_bootstrap_and_attribute_fallback_use_the_same_detection,
  platform_bootstrap_and_attribute_fallback_use_the_same_detection
);

function runScript(phone: boolean, agent: string) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === INTERFACE_QUERY && phone,
  }));
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(agent);
  new Function(interfaceBootstrapScript())();
}

describe('interface decision', () => {
  it('updates every interface subscriber and keeps the pointer attribute current', async () => {
    let coarse = true;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === COARSE_POINTER_QUERY && coarse,
    }));
    root.setAttribute('data-platform', 'android');
    root.setAttribute('data-input', 'keyboard');
    writeInterfaceAttribute('desktop');
    expect(readInterface()).toBe('desktop');
    expect(root.getAttribute(INTERFACE_POINTER_ATTRIBUTE)).toBe('coarse');

    function Subscriber() {
      return createElement('span', null, useInterface());
    }
    const container = document.createElement('div');
    const rendered = createRoot(container);
    try {
      await act(async () =>
        rendered.render(
          createElement('div', null, createElement(Subscriber), createElement(Subscriber))
        )
      );
      expect(container.textContent).toBe('desktopdesktop');
      await act(async () => writeInterfaceAttribute('phone'));
      expect(container.textContent).toBe('phonephone');
      expect(readInterface()).toBe('phone');
      expect(root.getAttribute(INTERFACE_POINTER_ATTRIBUTE)).toBe('coarse');
      coarse = false;
      await act(async () => writeInterfaceAttribute('desktop'));
      expect(container.textContent).toBe('desktopdesktop');
      expect(root.getAttribute(INTERFACE_POINTER_ATTRIBUTE)).toBe('fine');
      expect(root.getAttribute('data-platform')).toBe('android');
      expect(root.getAttribute('data-input')).toBe('keyboard');
    } finally {
      await act(async () => rendered.unmount());
    }
  });

  it('uses the phone interface when the query matches', () => {
    expect(decideInterface(true)).toBe('phone');
    expect(decideInterface(false)).toBe('desktop');
  });

  it('names Android only when the user agent says so', () => {
    expect(platformFromUserAgent('Mozilla/5.0 (Linux; Android 15; Pixel)')).toBe('android');
    expect(platformFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)')).toBe('ios');
    expect(platformFromUserAgent('Mozilla/5.0 (Windows NT 10.0)')).toBe('ios');
    expect(platformFromUserAgent(undefined)).toBe('ios');
  });

  it('writes both attributes before paint from the script', () => {
    runScript(true, 'Mozilla/5.0 (Linux; Android 15)');
    expect(root.getAttribute('data-interface')).toBe('phone');
    expect(root.getAttribute('data-platform')).toBe('android');
    runScript(false, 'Mozilla/5.0 (Macintosh)');
    expect(root.getAttribute('data-interface')).toBe('desktop');
    expect(root.getAttribute('data-platform')).toBe('ios');
  });

  it('reads null before the attribute exists and ignores unknown values', () => {
    expect(readInterface()).toBeNull();
    root.setAttribute('data-interface', 'tablet');
    expect(readInterface()).toBeNull();
    root.setAttribute('data-interface', 'desktop');
    expect(readInterface()).toBe('desktop');
    root.setAttribute('data-platform', 'android');
    expect(readPlatform()).toBe('android');
  });

  it('installs the input flag: pointer first, keyboard on Tab, pointer on a press, once only', () => {
    const added = vi.spyOn(document, 'addEventListener');
    runScript(false, 'Mozilla/5.0 (Macintosh)');
    expect(root.getAttribute('data-input')).toBe('pointer');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(root.getAttribute('data-input')).toBe('pointer');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    expect(root.getAttribute('data-input')).toBe('keyboard');
    document.dispatchEvent(new Event('pointerdown'));
    expect(root.getAttribute('data-input')).toBe('pointer');
    const listeners = added.mock.calls.length;
    runScript(false, 'Mozilla/5.0 (Macintosh)');
    expect(added.mock.calls.length).toBe(listeners);
  });

  it('keeps the script free of a closing tag', () => {
    expect(interfaceBootstrapScript()).not.toMatch(/<\//);
  });
});
