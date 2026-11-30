import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { buttonClass } from './button';
import { SegmentedControl, TabStrip, Toggle } from './controls';

function chosenSegmentIsMarkedByItsFillAlone() {
  const tree = JSDOM.fragment(renderToStaticMarkup(
    <SegmentedControl label="Period" value="day" onChange={() => {}} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} />
  ));
  const chosen = tree.querySelector('[aria-checked="true"]')!;
  expect([...chosen.classList]).toEqual(expect.arrayContaining(['bg-surface-3', 'border-transparent', 'text-text']));
  expect(chosen.className).not.toContain('control-edge');
  expect(tree.querySelector('[aria-checked="false"]')!.classList.contains('border-transparent')).toBe(true);
}

function secondaryButtonDrawsNoControlEdge() {
  const classes = buttonClass({});
  expect(classes.split(/\s+/)).toEqual(expect.arrayContaining(['border-transparent', 'bg-surface-2']));
  expect(classes).not.toContain('control-edge');
}

function switchTrackKeepsTheControlEdge() {
  const tree = JSDOM.fragment(renderToStaticMarkup(<Toggle label="Notifications" checked={false} onChange={() => {}} />));
  expect(tree.querySelector('.sl-bare-control')?.getAttribute('aria-hidden')).toBe('true');
  expect(tree.querySelector('.sl-field')).toBeNull();
}

function underlineTabsTakeTheDefaultHeight() {
  const tree = JSDOM.fragment(renderToStaticMarkup(<TabStrip label="Activity" active="holders" onChange={() => {}} tabs={[{ id: 'holders', label: 'Holders' }, { id: 'trades', label: 'Trades' }]} />));
  const tabs = [...tree.querySelectorAll('[role="tab"]')];
  expect(tabs).toHaveLength(2);
  for (const tab of tabs) {
    expect(tab.classList.contains('min-h-control-height-md')).toBe(true);
    expect(tab.classList.contains('min-h-11')).toBe(false);
  }
}

test(chosenSegmentIsMarkedByItsFillAlone.name, chosenSegmentIsMarkedByItsFillAlone);
test(secondaryButtonDrawsNoControlEdge.name, secondaryButtonDrawsNoControlEdge);
test(switchTrackKeepsTheControlEdge.name, switchTrackKeepsTheControlEdge);
test(underlineTabsTakeTheDefaultHeight.name, underlineTabsTakeTheDefaultHeight);
