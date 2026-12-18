// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { SocialLinksDisclosure, linkProblem, slotLinkProblem } from './social-links-disclosure';

let root: Root | undefined;
let host: HTMLDivElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

test('socialSlotsCheckTheirHost', () => {
  for (const ok of ['https://x.com/paxe', 'https://www.x.com/paxe', 'https://twitter.com/paxe', 'https://WWW.Twitter.com/paxe']) {
    expect(slotLinkProblem('x', ok)).toBeNull();
  }
  for (const ok of ['https://t.me/paxe', 'https://www.t.me/paxe', 'https://telegram.me/paxe', 'https://www.telegram.me/paxe']) {
    expect(slotLinkProblem('telegram', ok)).toBeNull();
  }
  const xRefusal = slotLinkProblem('x', 'https://example.com/paxe');
  const telegramRefusal = slotLinkProblem('telegram', 'https://x.com/paxe');
  expect(xRefusal).toMatch(/\bX\b/);
  expect(xRefusal).toContain('x.com');
  expect(telegramRefusal).toContain('Telegram');
  expect(telegramRefusal).toContain('t.me');
  expect(xRefusal).not.toBe(telegramRefusal);
  for (const bad of ['https://x.com.evil.io/a', 'https://notx.com/a', 'https://mobile.twitter.com/a']) expect(slotLinkProblem('x', bad)).toBe(xRefusal);
  for (const bad of ['https://telegram.org/a', 'https://t.me.example/a']) expect(slotLinkProblem('telegram', bad)).toBe(telegramRefusal);
  // Other slots keep their rule: any https link.
  expect(slotLinkProblem('website', 'https://x.com/paxe')).toBeNull();
  expect(slotLinkProblem('other', 'https://t.me/paxe')).toBeNull();
  expect(slotLinkProblem('website', 'https://example.com')).toBeNull();
  // The general rule still comes first.
  expect(slotLinkProblem('x', 'http://x.com/paxe')).toContain('https');

  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<SocialLinksDisclosure links={['https://example.com/a', 'https://x.com/b']} onChange={() => {}} defaultOpen />));
  // Restored links go to the slot whose host they carry.
  expect(host.querySelector<HTMLInputElement>('#create-link-x')!.value).toBe('https://x.com/b');
  expect(host.querySelector<HTMLInputElement>('#create-link-website')!.value).toBe('https://example.com/a');
  expect(host.querySelector('#create-link-x')!.getAttribute('aria-invalid')).not.toBe('true');
});

test('socialSlotsCheckTheirHost shows the refusal on the field and the row', () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  let preview: string[] = [];
  function Harness() {
    const [links, setLinks] = React.useState<string[]>([]);
    return <SocialLinksDisclosure links={links} onChange={(next, accepted) => { setLinks(next); preview = accepted; }} defaultOpen />;
  }
  act(() => root!.render(<Harness />));
  const input = host.querySelector<HTMLInputElement>('#create-link-telegram')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, 'https://x.com/paxe');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(preview).toEqual([]);
  expect(host.querySelector('#create-link-telegram')!.getAttribute('aria-invalid')).toBe('true');
  expect(host.textContent).toContain(slotLinkProblem('telegram', 'https://x.com/paxe')!);
  expect(host.querySelector<HTMLInputElement>('#create-link-telegram')!.value).toBe('https://x.com/paxe');
  act(() => {
    setter.call(input, 'https://t.me/paxe');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(preview).toEqual(['https://t.me/paxe']);
});

test('linkWithWhitespaceIsRefusedBeforeParsing', () => {
  const RealURL = globalThis.URL;
  const parsed: string[] = [];
  const Counting = new Proxy(RealURL, {
    construct(target, args) {
      parsed.push(String(args[0]));
      return Reflect.construct(target, args);
    },
  });
  globalThis.URL = Counting as typeof URL;
  try {
    const cases = ['https://my coin.com', 'https://my\u00a0coin.com', 'https://mycoin.com/a b', ' https://my coin.com '];
    const spaced = cases.map(value => linkProblem(value));
    for (const problem of spaced) {
      expect(problem).toBeTruthy();
      expect(problem).toBe(spaced[0]);
    }
    expect(spaced[0]).toMatch(/space/i);
    const undotted = ['https://localhost/a', 'https://mycoin', 'https://.com', 'https://my..coin.com', 'https://-coin.com'].map(value => linkProblem(value));
    for (const problem of undotted) {
      expect(problem).toBeTruthy();
      expect(problem).toBe(undotted[0]);
    }
    for (const slot of ['x', 'telegram', 'website', 'other'] as const) {
      expect(slotLinkProblem(slot, 'https://my coin.com')).toBe(spaced[0]);
    }
    expect(parsed).toEqual([]);
  } finally {
    globalThis.URL = RealURL;
  }
  expect(linkProblem('https://mycoin.com/path?q=1#top')).toBeNull();
  expect(linkProblem('https://mycoin.com:8443/a')).toBeNull();
});

test('a fresh draft accepts five links and keeps the fifth when the fourth is cleared', () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  let saved: string[] = [];
  function Harness() {
    const [links, setLinks] = React.useState<string[]>([]);
    return <SocialLinksDisclosure links={links} onChange={next => { saved = next; setLinks(next); }} defaultOpen />;
  }
  act(() => root!.render(<Harness />));
  function fill(slot: string, value: string) {
    const input = host!.querySelector<HTMLInputElement>(`#create-link-${slot}`)!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  fill('x', 'https://x.com/lake');
  fill('telegram', 'https://t.me/lake');
  fill('website', 'https://example.com');
  fill('other-0', 'https://example.org');
  fill('other-1', 'https://example.net');
  expect(saved).toHaveLength(5);
  expect(host.querySelectorAll('input')).toHaveLength(5);
  fill('other-0', '');
  expect(saved).toHaveLength(4);
  expect(saved[3]).toBe('https://example.net');
});
