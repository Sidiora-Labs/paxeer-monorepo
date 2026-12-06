import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GET } from '@/app/api/candle/[...path]/route';
import { PNS_TLD, websiteUrl } from '@/lib/pns';
import { SWAP_TOKENS } from '@/lib/swap/constants';
import { ALLOWED_MEDIA_ORIGINS, safeMediaPath } from './media-policy';
import { EXTERNAL_NAVIGATION_ORIGINS, validatedExternalUrl } from './navigation';

const REMOVED_ORIGINS = [
  'https://app.hyperpaxeer.com',
  'https://dao.hyperpaxeer.com',
  'https://sidiora.fun',
  'https://cdn.redixusercontent.ocfstudio.com',
  'https://app.webpoints.app',
  'https://crossverse.app',
];

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_PNS_SHELL_DOMAIN', undefined));
afterEach(() => vi.unstubAllEnvs());

function removed_origins_are_rejected() {
  for (const origin of REMOVED_ORIGINS) {
    expect(EXTERNAL_NAVIGATION_ORIGINS.has(origin)).toBe(false);
    expect(ALLOWED_MEDIA_ORIGINS.has(origin)).toBe(false);
    expect(validatedExternalUrl(`${origin}/app`)).toBeNull();
    expect(safeMediaPath(`${origin}/icon.png`)).toBe('/wallet/default_icon.webp');
  }
  expect(validatedExternalUrl('https://paxscan.io/tx/0x01')?.origin).toBe('https://paxscan.io');
  expect(
    safeMediaPath('https://raw.githubusercontent.com/Paxeer-Network/brand/main/icon.png')
  ).toBe(
    '/wallet/api/media/?url=https%3A%2F%2Fraw.githubusercontent.com%2FPaxeer-Network%2Fbrand%2Fmain%2Ficon.png'
  );
}

function external_navigation_requires_an_exact_allowed_origin() {
  for (const origin of EXTERNAL_NAVIGATION_ORIGINS) {
    const url = `${origin}/app?view=markets#tokens`;
    expect(validatedExternalUrl(url)?.href).toBe(url);
    for (const rejected of [
      `${origin}.example/app`,
      origin.replace('https://', 'https://other.'),
      `${origin}:8443/app`,
      origin.replace('https://', 'http://'),
      origin.replace('https://', 'https://user:password@'),
      `${origin}@example.com/app`,
    ]) {
      expect(validatedExternalUrl(rejected)).toBeNull();
    }
  }
  expect(validatedExternalUrl('https://unlisted.example/app')).toBeNull();
  expect(validatedExternalUrl('https://example.com/?next=https://paxscan.io')).toBeNull();
}

function configured_name_websites_do_not_bypass_the_origin_allowlist() {
  vi.stubEnv('NEXT_PUBLIC_PNS_SHELL_DOMAIN', 'Names.Example');
  for (const label of ['alice', 'alice-123']) {
    const url = websiteUrl(label);
    expect(url).toBe(`https://${label}.${PNS_TLD}.names.example/`);
    expect(EXTERNAL_NAVIGATION_ORIGINS.has(new URL(url!).origin)).toBe(false);
    expect(validatedExternalUrl(url!)).toBeNull();
    expect(validatedExternalUrl(`${url}about?view=profile#contact`)).toBeNull();
  }
  for (const origin of REMOVED_ORIGINS) {
    expect(validatedExternalUrl(`${origin}/app`)).toBeNull();
  }
}

function name_websites_reject_nested_names_and_other_origins() {
  vi.stubEnv('NEXT_PUBLIC_PNS_SHELL_DOMAIN', 'names.example');
  const nameHost = `alice.${PNS_TLD}.names.example`;
  for (const url of [
    `https://nested.${nameHost}/`,
    `https://${PNS_TLD}.names.example/`,
    'https://names.example/',
    'https://alice.names.example/',
    'https://alice.other.names.example/',
    `https://${nameHost}.other.example/`,
    `https://${nameHost}:8443/`,
    `http://${nameHost}/`,
    `https://user:password@${nameHost}/`,
    `https://${nameHost}@other.example/`,
    `https://ab.${PNS_TLD}.names.example/`,
    `https://alice_name.${PNS_TLD}.names.example/`,
    `https://${'a'.repeat(65)}.${PNS_TLD}.names.example/`,
  ]) {
    expect(validatedExternalUrl(url), url).toBeNull();
  }
}

function name_websites_require_a_valid_shell_domain() {
  for (const shellDomain of [undefined, '', 'https://names.example', 'names.example:8443']) {
    vi.stubEnv('NEXT_PUBLIC_PNS_SHELL_DOMAIN', shellDomain);
    expect(websiteUrl('alice')).toBeNull();
    expect(validatedExternalUrl(`https://alice.${PNS_TLD}.names.example/`)).toBeNull();
    expect(validatedExternalUrl('https://colosseum.hyperpaxeer.com/')?.origin).toBe(
      'https://colosseum.hyperpaxeer.com'
    );
  }
}

function usid_icon_is_a_bundled_public_file() {
  const usid = SWAP_TOKENS.find((token) => token.symbol === 'USID');
  expect(usid).toBeDefined();
  const icon = usid?.iconUrl;
  if (!icon) throw new Error('USID must declare a local icon');
  expect(icon).toMatch(/^\/wallet\/[A-Za-z0-9_/-]+\.webp$/);
  expect(safeMediaPath(icon)).toBe(icon);
  const publicRoot = path.resolve(__dirname, '../../../public');
  const asset = path.resolve(publicRoot, icon.slice('/wallet/'.length));
  expect(asset.startsWith(`${publicRoot}${path.sep}`)).toBe(true);
  expect(statSync(asset).isFile()).toBe(true);
  const bytes = readFileSync(asset);
  expect(bytes.subarray(0, 4).toString()).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString()).toBe('WEBP');
}

async function candle_reports_its_retired_upstream() {
  const response = await GET();
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    error: {
      code: 'CANDLE_UPSTREAM_RETIRED',
      message: 'Candle data is unavailable because its upstream has been retired',
    },
  });
}

test(removed_origins_are_rejected.name, removed_origins_are_rejected);
test(
  external_navigation_requires_an_exact_allowed_origin.name,
  external_navigation_requires_an_exact_allowed_origin
);
test(
  configured_name_websites_do_not_bypass_the_origin_allowlist.name,
  configured_name_websites_do_not_bypass_the_origin_allowlist
);
test(
  name_websites_reject_nested_names_and_other_origins.name,
  name_websites_reject_nested_names_and_other_origins
);
test(name_websites_require_a_valid_shell_domain.name, name_websites_require_a_valid_shell_domain);
test(usid_icon_is_a_bundled_public_file.name, usid_icon_is_a_bundled_public_file);
test(candle_reports_its_retired_upstream.name, candle_reports_its_retired_upstream);
