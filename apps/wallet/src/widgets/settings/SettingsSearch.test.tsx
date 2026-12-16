// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { mount } from '@/account/test/render';
import { SettingsSearch } from './SettingsSearch';
import {
  SETTINGS_INDEX,
  matchesQuery,
  searchSettings,
  type SettingsIndexEntry,
} from './settingsIndex';
import { shellPageComponent } from '@/widgets/shell/registerShellRoute';
import './shell-route';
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

test('"noti" finds the Notifications page without inactive category controls', () => {
  const results = searchSettings('noti', { mode: 'local', hasPage: partA });
  expect(results.map((entry) => entry.id)).toEqual(['notifications']);
});

test('entries of a custody mode or of an unregistered page are left out', () => {
  expect(searchSettings('phrase', { mode: 'local', hasPage: everyPage }).map((e) => e.id)).toEqual([
    'phrase',
  ]);
  expect(searchSettings('phrase', { mode: 'embedded', hasPage: everyPage })).toEqual([]);
  expect(searchSettings('phrase', { mode: null, hasPage: everyPage })).toEqual([]);
  expect(
    searchSettings('device', { mode: 'embedded', hasPage: everyPage }).map((e) => e.id)
  ).toEqual(['device-lock']);
  expect(searchSettings('phrase', { mode: 'local', hasPage: partA })).toEqual([]);
  expect(searchSettings('sign', { mode: null, hasPage: () => false }).map((e) => e.id)).toEqual([
    'sign-out',
  ]);
});

test('every index slug is a page slug and opens a registered settings page', () => {
  for (const entry of SETTINGS_INDEX) {
    if (entry.slug === '') continue;
    expect(SETTINGS_SLUG_RE.test(entry.slug), entry.slug).toBe(true);
    expect(shellPageComponent('settings', entry.slug), entry.slug).toBeDefined();
  }
});

test('the results list picks an entry; no match shows the no-results state with the query', async () => {
  const picked: SettingsIndexEntry[] = [];
  let view = await mount(
    <SettingsSearch
      query="noti"
      mode="local"
      hasPage={partA}
      noResultsTitle="No settings match"
      onSelect={(e) => picked.push(e)}
    />
  );
  try {
    expect(view.all('[data-result]')).toHaveLength(1);
    expect(view.text('[role="status"]')).toBe('1 result');
    await view.click('[data-result="notifications"] button');
    expect(picked.map((entry) => entry.id)).toEqual(['notifications']);
  } finally {
    await view.unmount();
  }
  view = await mount(
    <SettingsSearch
      query="zzz"
      mode="local"
      hasPage={partA}
      noResultsTitle="No settings match “{query}”."
      onSelect={() => undefined}
    />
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

async function settings_security_search_opens_registered_pages() {
  const queries = [
    ['PIN', 'Change PIN', 'security/change-pin'],
    ['recovery phrase', 'Show recovery phrase', 'security/recovery-phrase'],
    ['phrase', 'Show recovery phrase', 'security/recovery-phrase'],
    ['seed', 'Show recovery phrase', 'security/recovery-phrase'],
    ['private key', 'Show private key', 'security/private-key'],
    ['export', 'Show private key', 'security/private-key'],
  ];
  for (const [query, title, slug] of queries) {
    const opened: string[] = [];
    const view = await mount(
      <SettingsSearch
        query={query}
        mode="local"
        hasPage={(page) => Boolean(shellPageComponent('settings', page))}
        noResultsTitle="No settings match"
        onSelect={(entry) => opened.push(entry.slug)}
      />
    );
    try {
      const results = searchSettings(query, {
        mode: 'local',
        hasPage: (page) => Boolean(shellPageComponent('settings', page)),
      });
      const entry = results.find((entry) => entry.slug === slug);
      expect(entry?.title).toBe(title);
      expect(shellPageComponent('settings', slug)).toBeTypeOf('function');
      await view.click(`[data-result="${entry!.id}"] button`);
      expect(opened).toEqual([slug]);
    } finally {
      await view.unmount();
    }
  }
}

function settings_secret_search_is_limited_to_on_device_wallets() {
  for (const mode of ['local', 'embedded', 'injected', null] as const) {
    for (const query of ['recovery phrase', 'private key', 'seed', 'export']) {
      const result = searchSettings(query, {
        mode,
        hasPage: (slug) => Boolean(shellPageComponent('settings', slug)),
      });
      expect(result.map((entry) => entry.slug)).toEqual(
        mode === 'local'
          ? [
              query === 'private key' || query === 'export'
                ? 'security/private-key'
                : 'security/recovery-phrase',
            ]
          : []
      );
    }
  }
}

function settings_developer_search_matches_visible_controls() {
  for (const developerMode of [false, true]) {
    for (const [query, id] of [
      ['nonce', 'nonce'],
      ['transaction fee', 'fee'],
    ]) {
      expect(
        searchSettings(query, {
          mode: 'local',
          developerMode,
          hasPage: (slug) => Boolean(shellPageComponent('settings', slug)),
        }).map((entry) => entry.id)
      ).toEqual(developerMode ? [id] : []);
    }
  }
  for (const [query, id] of [
    ['passkey', 'passkey'],
    ['remove wallet', 'remove-wallet'],
  ]) {
    expect(
      searchSettings(query, { mode: 'local', developerMode: true, hasPage: everyPage }).map(
        (entry) => entry.id
      )
    ).toEqual([id]);
  }
  for (const query of ['add network', 'developer mode']) {
    expect(
      searchSettings(query, { mode: 'local', developerMode: true, hasPage: everyPage })
    ).toEqual([]);
  }
}

test(
  settings_security_search_opens_registered_pages.name,
  settings_security_search_opens_registered_pages
);
test(
  settings_secret_search_is_limited_to_on_device_wallets.name,
  settings_secret_search_is_limited_to_on_device_wallets
);
test(
  settings_developer_search_matches_visible_controls.name,
  settings_developer_search_matches_visible_controls
);
