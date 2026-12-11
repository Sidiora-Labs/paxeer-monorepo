// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import * as fields from './create-form-fields';
import { CreateFormFields, NAME_MAX_BYTES, SYMBOL_MAX_BYTES, fieldMessage } from './create-form-fields';
import { validateDraft } from './creation-domain';
import { validateCreationDraft, type CreationDraftV2 } from './creation-storage';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const creator = '0x1234567890abcdef1234567890abcdef12345678';
const FAMILY = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}';
const ROCKET = '\u{1F680}';

function coinDraft(changes: Partial<CreationDraftV2> = {}): CreationDraftV2 {
  return {
    draftId: 'create-validation', version: 2, creator, chainId: 125,
    name: 'Paxe', symbol: 'PAXE', description: '', tags: [], socialLinks: [], uploadRefs: [], firstBuyRaw: '0',
    opticalSelection: 'standard', updatedAt: Date.now(), feeStrategy: 0, ...changes,
  };
}

/** The form fields wired the way the wizard wires them: every edit lands in the draft and is validated again. */
function Harness({ initial }: { initial: CreationDraftV2 }) {
  const [draft, setDraft] = useState(initial);
  const errors = validateCreationDraft(draft);
  return (
    <>
      <output id="draft-name">{draft.name}</output>
      <output id="draft-symbol">{draft.symbol}</output>
      <CreateFormFields
        draft={draft}
        errors={errors}
        locked={false}
        onEdit={(key, value) => setDraft(current => ({ ...current, [key]: value }))}
        registeredOpticals={[]}
        registry={{ state: 'ready' }}
        opticalReason={() => null}
      />
    </>
  );
}

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

function mount(initial = coinDraft()) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Harness initial={initial} />));
  mounted.push({ root, container });
  return container;
}

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!;
  act(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function blur(element: HTMLElement) {
  act(() => {
    element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

const input = (container: HTMLElement, id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!;
const textarea = (container: HTMLElement, id: string) => container.querySelector<HTMLTextAreaElement>(`#${id}`)!;
const text = (container: HTMLElement, selector: string) => container.querySelector(selector)?.textContent ?? '';

function descriptionAcceptsNewlinesAndZwj() {
  for (const description of ['First line\nSecond line', 'Windows\r\nline', `Built by a ${FAMILY} team`, `Line\n${FAMILY}\nLine`]) {
    expect(validateCreationDraft(coinDraft({ description })).description).toBeUndefined();
    // The reviewed draft goes through the domain rule as a whole; it must agree with the form.
    expect(validateDraft(coinDraft({ description }), Date.now()).description).toBeUndefined();
  }
  const container = mount();
  const field = textarea(container, 'create-description');
  type(field, 'Line one\nLine two');
  expect(field.getAttribute('aria-invalid')).toBeNull();
  expect(text(container, '#create-description-count')).toBe('17/4096');
  type(field, `Our ${FAMILY}`);
  expect(field.getAttribute('aria-invalid')).toBeNull();
  // The domain bound counts the same unit as the counter: 4,096 accented letters pass both.
  expect(validateCreationDraft(coinDraft({ description: '\u00e9'.repeat(4096) })).description).toBeUndefined();
  expect(validateDraft(coinDraft({ description: '\u00e9'.repeat(4096) }), Date.now()).description).toBeUndefined();
  // Invisible and direction characters stay refused, even in the description.
  for (const description of ['Hidden\u202eflip', 'Bell\u0007', '\u200dleading join', 'double\u200d\u200djoin']) {
    expect(validateCreationDraft(coinDraft({ description })).description).toBeDefined();
  }
}
test(descriptionAcceptsNewlinesAndZwj.name, descriptionAcceptsNewlinesAndZwj);

function nameAndTickerCountWhatTheUserSees() {
  // The limit is bytes (the coin-on-chain flow uses the same rule): counter, message and rule all say bytes.
  const rockets = mount(coinDraft({ name: ROCKET.repeat(13) }));
  expect(text(rockets, '#create-name-count')).toBe(`52/${NAME_MAX_BYTES} bytes`);
  expect(input(rockets, 'create-name').getAttribute('aria-invalid')).toBe('true');
  expect(text(rockets, '#create-name-error')).toContain(`${NAME_MAX_BYTES} bytes`);
  expect(text(rockets, '#create-name-error')).not.toContain('characters');

  const accents = mount(coinDraft({ name: '\u00e9'.repeat(30) }));
  expect(text(accents, '#create-name-count')).toBe(`60/${NAME_MAX_BYTES} bytes`);
  expect(text(accents, '#create-name-error')).toContain(`${NAME_MAX_BYTES} bytes`);

  // At the limit the counter and the rule agree that it fits.
  const full = mount(coinDraft({ name: '\u00e9'.repeat(25) }));
  expect(text(full, '#create-name-count')).toBe(`50/${NAME_MAX_BYTES} bytes`);
  expect(input(full, 'create-name').getAttribute('aria-invalid')).toBeNull();

  // A joined emoji is one symbol to the reader and is not a control character.
  for (const name of [`${FAMILY} Club`, `Fire \u2764\ufe0f\u200d\u{1F525}`]) {
    expect(validateCreationDraft(coinDraft({ name })).name).toBeUndefined();
  }
  for (const name of ['\u200dPaxe', 'Paxe\u200d', 'Pa\u200d\u200dxe', 'Pa\u202exe']) {
    expect(validateCreationDraft(coinDraft({ name })).name).toBe('unsafe_text');
  }

  // The ticker holds letters and digits only, so a character and a byte are the same thing there.
  const ticker = mount(coinDraft({ symbol: '' }));
  const symbol = input(ticker, 'create-symbol');
  type(symbol, `PAX${ROCKET}`);
  expect(text(ticker, '#draft-symbol')).toBe('PAX');
  expect(text(ticker, '#create-symbol-count')).toBe(`3/${SYMBOL_MAX_BYTES}`);
  expect(symbol.getAttribute('aria-invalid')).toBeNull();
  expect(validateCreationDraft(coinDraft({ symbol: 'A'.repeat(SYMBOL_MAX_BYTES + 1) })).symbol).toBe('invalid_text');
  expect(fieldMessage('symbol', 'invalid_text', 'A'.repeat(SYMBOL_MAX_BYTES + 1))).toContain(`${SYMBOL_MAX_BYTES} letters or digits`);
}
test(nameAndTickerCountWhatTheUserSees.name, nameAndTickerCountWhatTheUserSees);

function eachRuleHasItsOwnMessage() {
  const description = [
    validateCreationDraft(coinDraft({ description: 'x'.repeat(4097) })).description,
    validateCreationDraft(coinDraft({ description: 'Hidden\u202eflip' })).description,
  ];
  expect(description[0]).toBe('Keep the description to 4,096 characters or fewer');
  expect(description[1]).toBe('Description must not contain control or text direction characters');

  for (const field of ['name', 'symbol'] as const) {
    const max = field === 'name' ? NAME_MAX_BYTES : SYMBOL_MAX_BYTES;
    const cases = ['', '   ', 'A'.repeat(max + 1), 'A\u0007'];
    const messages = cases.map(value => fieldMessage(field, validateCreationDraft(coinDraft({ [field]: value }))[field], value));
    for (const message of messages) expect(message).toBeTruthy();
    expect(new Set(messages).size).toBe(cases.length);
  }
  expect(fieldMessage('name', 'invalid_text', '')).toBe('Add a coin name');
  expect(fieldMessage('name', 'invalid_text', '   ')).toBe('Name can\u2019t be only spaces');
  expect(fieldMessage('symbol', 'invalid_text', '')).toBe('Add a ticker');

  const container = mount();
  type(textarea(container, 'create-description'), 'Hidden\u202eflip');
  expect(text(container, '#create-description-error')).toBe('Description must not contain control or text direction characters');
}
test(eachRuleHasItsOwnMessage.name, eachRuleHasItsOwnMessage);

function firstBuyAmountNamesTheRealProblem() {
  const problem = fields.firstBuyAmountProblem;
  expect(typeof problem).toBe('function');
  for (const value of ['', '0', '12', '12.5', '12.', '0.000001', '1000000000']) expect(problem(value)).toBeNull();
  for (const value of ['abc', '-1', '1,5', '.5', '1e3', ' 1', '1.2.3']) expect(problem(value)).toBe('Enter the amount in digits, like 25 or 2.5');
  expect(problem('1.1234567')).toBe('Use up to 6 decimal places');
  expect(problem('1000000000.000001')).toBe('Keep the first buy to 1,000,000,000 USDL or less');
  expect(problem('99999999999999999999999')).toBe('Keep the first buy to 1,000,000,000 USDL or less');
}
test(firstBuyAmountNamesTheRealProblem.name, firstBuyAmountNamesTheRealProblem);

function nameIsTrimmedAndTickerNormalised() {
  expect(validateCreationDraft(coinDraft({ name: '   ' })).name).toBe('invalid_text');
  expect(validateCreationDraft(coinDraft({ symbol: '   ' })).symbol).toBe('invalid_text');

  const container = mount(coinDraft({ name: '', symbol: '' }));
  const name = input(container, 'create-name');
  type(name, '   ');
  expect(text(container, '#draft-name')).toBe('');
  type(name, '  Paxe Coin  ');
  expect(text(container, '#draft-name')).toBe('Paxe Coin  ');
  blur(name);
  expect(text(container, '#draft-name')).toBe('Paxe Coin');

  const symbol = input(container, 'create-symbol');
  for (const [typed, kept] of [['abc', 'ABC'], ['A B', 'AB'], ['$PAX!', 'PAX'], ['pax1', 'PAX1']] as const) {
    type(symbol, typed);
    expect(text(container, '#draft-symbol')).toBe(kept);
    expect(symbol.value).toBe(kept);
    // Left-out characters are explained; a change of case alone is not.
    expect(text(container, '#create-symbol-helper').includes('A\u2013Z')).toBe(typed.toUpperCase() !== kept);
  }

  // A ticker restored from an older draft is put in the same form.
  const restored = mount(coinDraft({ symbol: '$pax!' }));
  expect(text(restored, '#draft-symbol')).toBe('PAX');
}
test(nameIsTrimmedAndTickerNormalised.name, nameIsTrimmedAndTickerNormalised);
