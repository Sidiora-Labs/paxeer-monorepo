// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decideInterface,
  INTERFACE_QUERY,
  interfaceBootstrapScript,
  platformFromUserAgent,
  readInterface,
  readPlatform,
} from './interface';

const root = document.documentElement;

afterEach(() => {
  root.removeAttribute('data-interface');
  root.removeAttribute('data-platform');
  root.removeAttribute('data-input');
  vi.restoreAllMocks();
});

function runScript(phone: boolean, agent: string) {
  window.matchMedia = ((query: string) => ({ matches: query === INTERFACE_QUERY && phone })) as typeof window.matchMedia;
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(agent);
  new Function(interfaceBootstrapScript())();
}

describe('interface decision', () => {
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
