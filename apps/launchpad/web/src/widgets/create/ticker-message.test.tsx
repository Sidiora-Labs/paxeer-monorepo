// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { CreateFormFields, NAME_MAX_BYTES } from './create-form-fields';
import { validateCreationDraft, type CreationDraftV2 } from './creation-storage';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const ACCEPTS = 'Tickers use letters A\u2013Z and digits 0\u20139 only';
const EMPTY = 'Add a ticker';
const ROCKET = '\u{1F680}';

function coinDraft(changes: Partial<CreationDraftV2> = {}): CreationDraftV2 {
  return {
    draftId: 'ticker-message', version: 2, creator: '0x1234567890abcdef1234567890abcdef12345678', chainId: 125,
    name: 'Paxe', symbol: '', description: '', tags: [], socialLinks: [], uploadRefs: [], firstBuyRaw: '0',
    opticalSelection: 'standard', updatedAt: Date.now(), feeStrategy: 0, ...changes,
  };
}

/** Wired like the wizard: every edit lands in the draft and is validated again. */
function Harness({ initial }: { initial: CreationDraftV2 }) {
  const [draft, setDraft] = useState(initial);
  return (
    <>
      <output id="draft-symbol">{draft.symbol}</output>
      <CreateFormFields
        draft={draft}
        errors={validateCreationDraft(draft)}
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

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The text the ticker field announces under itself: whatever its aria-describedby points at. */
function tickerMessage(container: HTMLElement): string {
  const input = container.querySelector<HTMLInputElement>('#create-symbol')!;
  const ids = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== 'create-symbol-count');
  return ids.map(id => container.querySelector(`#${id}`)?.textContent ?? '').join(' ').trim();
}

function tickerSaysWhatItAcceptsAfterARejectedCharacter() {
  const container = mount();
  const symbol = container.querySelector<HTMLInputElement>('#create-symbol')!;

  // An emoji in an empty field is left out; the field says why instead of only asking for a ticker.
  type(symbol, ROCKET);
  expect(container.querySelector('#draft-symbol')?.textContent).toBe('');
  expect(symbol.value).toBe('');
  expect(tickerMessage(container)).toBe(ACCEPTS);
  expect(container.textContent).toContain(ACCEPTS);
  expect(container.textContent).not.toContain(EMPTY);

  // Any other character outside A to Z and 0 to 9 is treated the same way.
  type(symbol, '$');
  expect(tickerMessage(container)).toBe(ACCEPTS);
  expect(container.textContent).not.toContain(EMPTY);

  // The next accepted keystroke clears the note.
  type(symbol, 'P');
  expect(symbol.value).toBe('P');
  expect(container.textContent).not.toContain(ACCEPTS);
  expect(symbol.getAttribute('aria-invalid')).toBeNull();

  // Left out after accepted characters: the ticker is valid and the note still explains it.
  type(symbol, `PAX${ROCKET}`);
  expect(symbol.value).toBe('PAX');
  expect(tickerMessage(container)).toBe(ACCEPTS);
  type(symbol, 'PAXE');
  expect(container.textContent).not.toContain(ACCEPTS);

  // Cleared without a rejected character, the field asks for a ticker again.
  type(symbol, '');
  expect(tickerMessage(container)).toBe(EMPTY);
  expect(container.textContent).not.toContain(ACCEPTS);

  // The name field's byte message is unchanged.
  const name = container.querySelector<HTMLInputElement>('#create-name')!;
  type(name, ROCKET.repeat(13));
  expect(container.querySelector('#create-name-error')?.textContent).toBe(
    `Name is 52 bytes, the limit is ${NAME_MAX_BYTES} bytes (emoji and accented letters take 2 to 4 bytes each)`,
  );
}
test(tickerSaysWhatItAcceptsAfterARejectedCharacter.name, tickerSaysWhatItAcceptsAfterARejectedCharacter);

function emptyTickerWithoutRejectionAsksForATicker() {
  const container = mount(coinDraft({ symbol: 'PAXE' }));
  const symbol = container.querySelector<HTMLInputElement>('#create-symbol')!;
  type(symbol, '');
  expect(tickerMessage(container)).toBe(EMPTY);
  expect(symbol.getAttribute('aria-invalid')).toBe('true');
  expect(container.textContent).not.toContain(ACCEPTS);
}
test(emptyTickerWithoutRejectionAsksForATicker.name, emptyTickerWithoutRejectionAsksForATicker);
