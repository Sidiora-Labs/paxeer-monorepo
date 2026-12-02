// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';
import { installPointerFocus } from './pointer-focus';

afterEach(() => document.documentElement.removeAttribute('data-pointer-focus'));

function pointerPressSetsThePointerFocusMark() {
  const stop = installPointerFocus(document);
  const stopBubbling = (event: Event) => event.stopPropagation();
  document.body.addEventListener('pointerdown', stopBubbling);
  try {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.documentElement.hasAttribute('data-pointer-focus')).toBe(true);
  } finally {
    document.body.removeEventListener('pointerdown', stopBubbling);
    stop();
  }
}

function tabKeyRemovesThePointerFocusMark() {
  const stop = installPointerFocus(document);
  try {
    for (const shiftKey of [false, true]) {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(document.documentElement.hasAttribute('data-pointer-focus')).toBe(true);
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true }));
      expect(document.documentElement.hasAttribute('data-pointer-focus')).toBe(false);
    }
  } finally {
    stop();
  }
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(document.documentElement.hasAttribute('data-pointer-focus')).toBe(false);
  document.documentElement.setAttribute('data-pointer-focus', '');
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  expect(document.documentElement.hasAttribute('data-pointer-focus')).toBe(true);
}

function otherKeysKeepThePointerFocusMark() {
  const stop = installPointerFocus(document);
  try {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    for (const key of ['Enter', 'Escape', 'ArrowDown']) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      expect(document.documentElement.hasAttribute('data-pointer-focus')).toBe(true);
    }
  } finally {
    stop();
  }
}

test(pointerPressSetsThePointerFocusMark.name, pointerPressSetsThePointerFocusMark);
test(tabKeyRemovesThePointerFocusMark.name, tabKeyRemovesThePointerFocusMark);
test(otherKeysKeepThePointerFocusMark.name, otherKeysKeepThePointerFocusMark);
