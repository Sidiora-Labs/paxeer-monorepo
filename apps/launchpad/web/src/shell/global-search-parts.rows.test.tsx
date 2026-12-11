import React from 'react';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import * as parts from './global-search-parts';

const pool = '0x' + 'ab'.repeat(20);
const token = '0x' + 'cd'.repeat(20);
const classes = (node: Element | null) => (node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

function coinRowIsAFiftySixPixelRowWithTickerAndShortAddress() {
  const { CoinRow } = parts;
  const render = (star: boolean) => JSDOM.fragment(renderToStaticMarkup(
    <CoinRow id="row" active={false} name="Paxeer Dog" symbol="PDOG" logo={null} mcapRaw="1250000000000"
      address={pool} tokenAddress={token} kind="pool" detail="2h" onSelect={() => {}}
      {...(star ? { starred: false, onToggleStar: () => {} } : {})} />,
  ));
  const tree = render(true);
  const option = tree.querySelector('[role="option"]')!;
  expect(classes(option)).toContain('min-h-14!');
  expect(classes(option.querySelector('[class*="size-avatar"]'))).toContain('size-avatar-lg');
  expect(option.textContent).toContain('Paxeer Dog');
  expect(option.textContent).toContain('$PDOG');
  expect(option.textContent).toContain('0xabab');
  expect(option.textContent).not.toMatch(/Coin 0x/);
  expect(option.textContent).toContain('2h');
  // The star is a sibling before the option, never nested inside it.
  const star = tree.querySelector('button[aria-pressed]')!;
  expect(star.getAttribute('aria-label')).toBe('Add Paxeer Dog to watchlist');
  expect(option.contains(star)).toBe(false);
  expect(star.compareDocumentPosition(option) & 4).toBeTruthy();
  expect(render(false).querySelector('button[aria-pressed]')).toBeNull();
}

function paletteSectionHasASentenceCaseHeadingAndItsAction() {
  const { PaletteSection, TextAction } = parts;
  const tree = JSDOM.fragment(renderToStaticMarkup(
    <PaletteSection label="Recently viewed" action={<TextAction onClick={() => {}}>Clear</TextAction>}>
      <p>rows</p>
    </PaletteSection>,
  ));
  const heading = tree.querySelector('section h3')!;
  expect(heading.textContent).toBe('Recently viewed');
  expect(classes(heading)).not.toContain('uppercase');
  expect(classes(heading)).toContain('font-semibold');
  expect(tree.querySelector('section')!.getAttribute('aria-labelledby')).toBe(heading.id);
  expect(heading.nextElementSibling?.textContent).toBe('Clear');
}

function fieldRowVariantIsBorderlessWithCloseLast() {
  const { PaletteInput } = parts;
  const tree = JSDOM.fragment(renderToStaticMarkup(
    <PaletteInput variant="row" value="pax" onChange={() => {}} inputRef={{ current: null }} onKeyDown={() => {}}
      listId="results" activeId={undefined} onPaste={() => {}} pasteState="idle" onClose={() => {}} />,
  ));
  const row = tree.querySelector('[data-slot="search-field-row"]')!;
  expect(classes(row)).toEqual(expect.arrayContaining(['min-h-14', 'sl-hairline']));
  // Borderless apart from the rule under it: the .sl-field shell is there for the focus ring, not for an edge.
  expect(classes(row)).toEqual(expect.arrayContaining(['border-x-0', 'border-t-0']));
  expect(Array.from(row.querySelectorAll('button'), button => button.getAttribute('aria-label'))).toEqual(['Clear search', 'Paste from clipboard', 'Close search']);
  const input = row.querySelector('input[role="combobox"]')!;
  expect(input.hasAttribute('data-autofocus')).toBe(true);
  expect(classes(input)).toContain('text-md');
  // The bordered field the search page draws keeps its look and has no close button.
  const field = JSDOM.fragment(renderToStaticMarkup(
    <PaletteInput value="" onChange={() => {}} inputRef={{ current: null }} onKeyDown={() => {}}
      listId="results" activeId={undefined} onPaste={() => {}} pasteState="idle" />,
  ));
  expect(classes(field.firstElementChild)).toContain('sl-field');
  expect(field.querySelector('button[aria-label="Close search"]')).toBeNull();
}

// The palette's text field takes the one ring from the .sl-field shell: drawn on keyboard focus, dropped on a pointer focus.
function paletteFieldShowsTheKeyboardRing() {
  const { PaletteInput } = parts;
  const tree = JSDOM.fragment(renderToStaticMarkup(
    <PaletteInput variant="row" value="pax" onChange={() => {}} inputRef={{ current: null }} onKeyDown={() => {}}
      listId="results" activeId={undefined} onPaste={() => {}} pasteState="idle" onClose={() => {}} />,
  ));
  const row = tree.querySelector('[data-slot="search-field-row"]')!;
  expect(classes(row)).toContain('sl-field');
  // The row draws or removes no outline itself; the shell's rule and the pointer-focus reset decide.
  expect(classes(row).filter(name => /^(?:[\w-]+:)*!?(?:outline|ring)(?:-[\w\[\]().%-]+)?!?$/.test(name))).toEqual([]);
  // Still a 56 px row with its bottom rule, no side or top edge, its icon first and close last.
  expect(classes(row)).toEqual(expect.arrayContaining(['min-h-14', 'sl-hairline', 'border-x-0', 'border-t-0']));
  expect(row.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  expect(row.lastElementChild?.getAttribute('aria-label')).toBe('Close search');
  // The input sits directly in the shell, so the shell's rule sees its focus; it keeps no important outline reset.
  const input = row.querySelector(':scope > input[role="combobox"]')!;
  expect(input).not.toBeNull();
  expect(classes(input)).toContain('outline-none');
  expect(classes(input)).not.toContain('outline-none!');
}

function keyHintsShowOnWideScreensAndOnPhonesWithAFinePointer() {
  const { KeyHints } = parts;
  const tree = JSDOM.fragment(renderToStaticMarkup(<KeyHints shortcut="Cmd K" />));
  const footer = tree.querySelector('[data-slot="search-key-hints"]')!;
  expect(classes(footer)).toEqual(expect.arrayContaining(['hidden', 'md:flex', 'pointer-fine:flex', 'min-h-11']));
  expect(Array.from(footer.querySelectorAll('kbd'), node => node.textContent)).toEqual(['Enter', 'Esc', 'Cmd K']);
  expect(footer.querySelector('input')).toBeNull();
}

test(coinRowIsAFiftySixPixelRowWithTickerAndShortAddress.name, coinRowIsAFiftySixPixelRowWithTickerAndShortAddress);
test(paletteSectionHasASentenceCaseHeadingAndItsAction.name, paletteSectionHasASentenceCaseHeadingAndItsAction);
test(fieldRowVariantIsBorderlessWithCloseLast.name, fieldRowVariantIsBorderlessWithCloseLast);
test(paletteFieldShowsTheKeyboardRing.name, paletteFieldShowsTheKeyboardRing);
test(keyHintsShowOnWideScreensAndOnPhonesWithAFinePointer.name, keyHintsShowOnWideScreensAndOnPhonesWithAFinePointer);
