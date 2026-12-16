// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { getMessages } from '@/lib/locale/messages';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { AdvancedPage } from './pages/AdvancedPage';

const messages = getMessages('en').settings;
const developerSwitch = `[role="switch"][aria-label="${messages.developerMode}"]`;
const hexSwitch = `[role="switch"][aria-label="${messages.showHexData}"]`;
let view: Mounted | undefined;

beforeEach(() => localStorage.clear());
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  localStorage.clear();
});

async function openAdvanced() {
  view = await mount(
    <LocaleProvider>
      <AdvancedPage />
    </LocaleProvider>
  );
  return view;
}

function expectAdvancedRows(current: Mounted, visible: boolean) {
  for (const row of ['fee', 'nonce', 'hex']) {
    expect(current.query(`[data-settings-row="${row}"]`) !== null).toBe(visible);
  }
}

test('developer mode starts off and hides fee, nonce and hex controls', async () => {
  const current = await openAdvanced();
  expect(current.query(developerSwitch)?.getAttribute('aria-checked')).toBe('false');
  expectAdvancedRows(current, false);
  expect(current.all('input[type="radio"]')).toHaveLength(0);
  expect(current.query(hexSwitch)).toBeNull();
});

test('developer mode reveals controls immediately and persists across reopening', async () => {
  let current = await openAdvanced();
  const toggle = current.query(developerSwitch);
  await current.click(developerSwitch);
  expect(current.query(developerSwitch)).toBe(toggle);
  expect(toggle?.getAttribute('aria-checked')).toBe('true');
  expectAdvancedRows(current, true);
  expect(current.all<HTMLInputElement>('input[type="radio"]').map((input) => input.value)).toEqual([
    messages.feeAuto,
    messages.feeEconomy,
    messages.feePriority,
    messages.feeCustom,
  ]);
  expect(preferencesRepository.read().developerMode).toBe(true);

  await current.unmount();
  current = await openAdvanced();
  expect(current.query(developerSwitch)?.getAttribute('aria-checked')).toBe('true');
  expectAdvancedRows(current, true);
  await current.click(developerSwitch);
  expect(current.query(developerSwitch)?.getAttribute('aria-checked')).toBe('false');
  expectAdvancedRows(current, false);
  expect(preferencesRepository.read().developerMode).toBe(false);
});

test('Show hex data persists and retains its value while developer mode is off', async () => {
  let current = await openAdvanced();
  await current.click(developerSwitch);
  expect(current.query(hexSwitch)?.getAttribute('aria-checked')).toBe('false');
  await current.click(hexSwitch);
  expect(current.query(hexSwitch)?.getAttribute('aria-checked')).toBe('true');
  expect(preferencesRepository.read().showHexData).toBe(true);
  await current.click(developerSwitch);
  expect(current.query(hexSwitch)).toBeNull();
  expect(preferencesRepository.read().showHexData).toBe(true);
  await current.click(developerSwitch);
  expect(current.query(hexSwitch)?.getAttribute('aria-checked')).toBe('true');

  await current.unmount();
  current = await openAdvanced();
  expect(current.query(hexSwitch)?.getAttribute('aria-checked')).toBe('true');
  await current.click(hexSwitch);
  expect(current.query(hexSwitch)?.getAttribute('aria-checked')).toBe('false');
  expect(preferencesRepository.read().showHexData).toBe(false);
  expect(preferencesRepository.read().developerMode).toBe(true);
});
