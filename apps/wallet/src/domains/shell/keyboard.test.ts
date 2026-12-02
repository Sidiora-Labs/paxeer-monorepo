// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { hasEditableFocus, keyboardViewportInset } from './keyboard';

function zoomedViewportDoesNotCountAsAKeyboard() {
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 0, scale: 1.5 }, true)).toBe(0);
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 0, scale: 1 }, false)).toBe(0);
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 0, scale: 1 }, true)).toBe(344);
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 44, scale: 1 }, true)).toBe(300);
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 0, scale: 1.01 }, true)).toBe(344);
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 0, scale: 0.99 }, true)).toBe(344);
  expect(keyboardViewportInset(844, { height: 500, offsetTop: 0, scale: 1.02 }, true)).toBe(0);
  expect(keyboardViewportInset(844, { height: 900, offsetTop: 0, scale: 1 }, true)).toBe(0);
}

function keyboardRequiresAnEditableFocusTarget() {
  const field = document.createElement('input');
  document.body.appendChild(field);
  try {
    field.focus();
    expect(hasEditableFocus(document.activeElement)).toBe(true);
    field.readOnly = true;
    expect(hasEditableFocus(document.activeElement)).toBe(false);
    field.readOnly = false;
    field.disabled = true;
    expect(hasEditableFocus(field)).toBe(false);
    field.disabled = false;
    field.type = 'checkbox';
    expect(hasEditableFocus(field)).toBe(false);
    const area = document.createElement('textarea');
    expect(hasEditableFocus(area)).toBe(true);
    area.readOnly = true;
    expect(hasEditableFocus(area)).toBe(false);
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    editor.appendChild(child);
    expect(hasEditableFocus(child)).toBe(true);
    child.setAttribute('contenteditable', 'false');
    expect(hasEditableFocus(child)).toBe(false);
    editor.setAttribute('inert', '');
    expect(hasEditableFocus(editor)).toBe(false);
    expect(hasEditableFocus(document.body)).toBe(false);
    expect(hasEditableFocus(null)).toBe(false);
  } finally {
    field.remove();
  }
}

test(zoomedViewportDoesNotCountAsAKeyboard.name, zoomedViewportDoesNotCountAsAKeyboard);
test(keyboardRequiresAnEditableFocusTarget.name, keyboardRequiresAnEditableFocusTarget);
