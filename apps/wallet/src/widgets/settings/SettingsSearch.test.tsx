// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { mount } from '@/account/test/render';
import { SettingsSearch } from './SettingsSearch';
import { SETTINGS_INDEX, matchesQuery, searchSettings, type SettingsIndexEntry } from './settingsIndex';
import { SETTINGS_PAGES, SETTINGS_SLUG_RE } from './settingsPages';

const partA = (slug: string) => slug in SETTINGS_PAGES || slug === 'contacts';
const everyPage = () => true;

test('a query matches a prefix of a title word or a keyword, case-insensitive', () => {
  const rpc = SETTINGS_INDEX.find((entry) => entry.id === 'rpc')!;
  expect(matchesQuery(rpc, 'cust')).toBe(true);
  expect(matchesQuery(rpc, 'RPC')).toBe(true);
  expect(matchesQuery(rpc, 'endp')).toBe(true);
  expect(matchesQuery(rpc, 'pc')).toBe(false);
  expect(matchesQuery(rpc, '   ')).toBe(false);
});

test('"noti" finds the Notifications page and its five categories', () => {
  const results = searchSettings('noti', { mode: 'local', hasPage: partA });
  expect(results.map((entry) => entry.id)).toEqual([
    'notifications',
    'tx_received',
    'tx_sent',
    'price_alert',
    'security_alerts',
    'news',
  ]);
});

test('entries of a custody mode or of an unregistered page are left out', () => {
  expect(searchSettings('phrase', { mode: 'local', hasPage: everyPage }).map((e) => e.id)).toEqual(['phrase']);
  expect(searchSettings('phrase', { mode: 'embedded', hasPage: everyPage })).toEqual([]);
  expect(searchSettings('phrase', { mode: null, hasPage: everyPage })).toEqual([]);
  expect(searchSettings('device', { mode: 'embedded', hasPage: everyPage }).map((e) => e.id)).toEqual([
    'device-lock',
  ]);
  expect(searchSettings('phrase', { mode: 'local', hasPage: partA })).toEqual([]);
  expect(searchSettings('sign', { mode: null, hasPage: () => false }).map((e) => e.id)).toEqual(['sign-out']);
});

test('every index slug is a page slug and every Part A entry opens a registered page', () => {
  for (const entry of SETTINGS_INDEX) {
    if (entry.slug === '') continue;
    expect(SETTINGS_SLUG_RE.test(entry.slug), entry.slug).toBe(true);
    if (!entry.slug.startsWith('security')) expect(partA(entry.slug), entry.slug).toBe(true);
  }
});

test('the results list picks an entry; no match shows the no-results state with the query', async () => {
  const picked: SettingsIndexEntry[] = [];
  let view = await mount(
    <SettingsSearch query="noti" mode="local" hasPage={partA} noResultsTitle="No settings match" onSelect={(e) => picked.push(e)} />
  );
  try {
    expect(view.all('[data-result]')).toHaveLength(6);
    expect(view.text('[role="status"]')).toBe('6 results');
    await view.click('[data-result="tx_sent"] button');
    expect(picked.map((entry) => entry.id)).toEqual(['tx_sent']);
  } finally {
    await view.unmount();
  }
  view = await mount(
    <SettingsSearch query="zzz" mode="local" hasPage={partA} noResultsTitle="No settings match “{query}”." onSelect={() => undefined} />
  );
  try {
    expect(view.query('[data-result]')).toBeNull();
    // The empty state is one sentence inside its card.
    expect(view.text('[role="status"]')).toBe('No settings match “zzz”.');
    expect(view.all('[data-settings-search="empty"] p')).toHaveLength(1);
  } finally {
    await view.unmount();
  }
});
