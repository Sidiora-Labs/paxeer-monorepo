// @vitest-environment jsdom

import { afterEach, expect, test, vi } from 'vitest';
import { PAXEER_CONFIG } from '../constants';
import { rootNetwork, virtualNetwork } from '../networks';
import { websiteUrl } from '../pns';
import { explorerUrl, openExplorerPath, openExternalUrl, validatedExternalUrl } from './navigation';

afterEach(() => {
  vi.restoreAllMocks();
});

function https_project_and_social_sites_open_in_a_separate_context() {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  for (const url of ['https://project.example/about', 'https://twitter.com/paxeer']) {
    expect(validatedExternalUrl(url)).toBeNull();
    expect(openExternalUrl(url)).toBe(false);
  }
  expect(opened).not.toHaveBeenCalled();
  for (const url of ['https://paxscan.io/about', 'https://x.com/paxeer']) {
    expect(validatedExternalUrl(url)?.href).toBe(url);
    expect(openExternalUrl(url)).toBe(true);
    expect(opened).toHaveBeenLastCalledWith(url, '_blank', 'noopener,noreferrer');
  }
}

function malformed_and_non_https_destinations_are_unavailable() {
  const opened = vi.spyOn(window, 'open');
  for (const url of [
    '',
    'not a URL',
    'http://project.example',
    'javascript:alert(1)',
    'data:text/html,hello',
    '//project.example',
    'https://user:password@project.example',
    'https://project.example\\other',
    'https://pro\nject.example',
    `https://project.example/${'a'.repeat(2048)}`,
  ]) {
    expect(validatedExternalUrl(url)).toBeNull();
    expect(openExternalUrl(url)).toBe(false);
  }
  expect(opened).not.toHaveBeenCalled();
}

function name_website_requires_configuration_and_an_allowed_origin() {
  const previous = process.env.NEXT_PUBLIC_PNS_SHELL_DOMAIN;
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    delete process.env.NEXT_PUBLIC_PNS_SHELL_DOMAIN;
    expect(websiteUrl('alice')).toBeNull();
    process.env.NEXT_PUBLIC_PNS_SHELL_DOMAIN = 'sites.example';
    const website = websiteUrl('alice');
    expect(website).toBe('https://alice.pax.sites.example/');
    if (!website) throw new Error('Configured names have a website URL');
    expect(validatedExternalUrl(website)).toBeNull();
    expect(openExternalUrl(website)).toBe(false);
    expect(opened).not.toHaveBeenCalled();
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_PNS_SHELL_DOMAIN;
    else process.env.NEXT_PUBLIC_PNS_SHELL_DOMAIN = previous;
  }
}

function explorer_navigation_uses_network_metadata_for_every_resource() {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  const network = virtualNetwork(125000009, 'Ninth chain');
  for (const path of ['/tx/0x1234', '/address/0x1234', '/token/0x1234']) {
    openExplorerPath(path);
    expect(opened).toHaveBeenLastCalledWith(
      `${PAXEER_CONFIG.explorerBase}${path}`,
      '_blank',
      'noopener,noreferrer'
    );
    const url = explorerUrl(path, network);
    expect(url).toBe(`${network.explorerUrl}${path}`);
    expect(new URL(url!).origin).not.toBe(window.location.origin);
    openExplorerPath(path, network);
    expect(opened).toHaveBeenLastCalledWith(url, '_blank', 'noopener,noreferrer');
  }
  openExplorerPath();
  expect(opened).toHaveBeenLastCalledWith(
    `${PAXEER_CONFIG.explorerBase}/`,
    '_blank',
    'noopener,noreferrer'
  );
}

function explorer_navigation_rejects_missing_bases_and_network_escape_paths() {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  const network = virtualNetwork(125000009, 'Ninth chain');
  for (const path of [
    'tx/0x1234',
    '//project.example/tx/0x1234',
    '/\\project.example',
    '/../../tx/0x1234',
    '/%2e%2e/tx/0x1234',
    '/.%2E/tx/0x1234',
    '/%2f%2fproject.example',
    '/%5cproject.example',
    '/tx/\n0x1234',
  ]) {
    expect(explorerUrl(path, network)).toBeNull();
    expect(openExplorerPath(path, network)).toBe(false);
    expect(explorerUrl(path, rootNetwork())).toBeNull();
  }
  for (const base of [
    '',
    '/explorer',
    'http://project.example',
    'javascript:alert(1)',
    'https://user:password@project.example',
    'https://project.example/?target=other',
    'https://project.example/#other',
  ]) {
    const unavailable = { ...network, explorerUrl: base };
    expect(explorerUrl('/tx/0x1234', unavailable)).toBeNull();
    expect(openExplorerPath('/tx/0x1234', unavailable)).toBe(false);
  }
  expect(opened).not.toHaveBeenCalled();
  expect(explorerUrl('/tx/0x1234?tab=logs#event', network)).toBe(
    `${network.explorerUrl}/tx/0x1234?tab=logs#event`
  );
}

test(
  https_project_and_social_sites_open_in_a_separate_context.name,
  https_project_and_social_sites_open_in_a_separate_context
);
test(
  malformed_and_non_https_destinations_are_unavailable.name,
  malformed_and_non_https_destinations_are_unavailable
);
test(
  name_website_requires_configuration_and_an_allowed_origin.name,
  name_website_requires_configuration_and_an_allowed_origin
);
test(
  explorer_navigation_uses_network_metadata_for_every_resource.name,
  explorer_navigation_uses_network_metadata_for_every_resource
);
test(
  explorer_navigation_rejects_missing_bases_and_network_escape_paths.name,
  explorer_navigation_rejects_missing_bases_and_network_escape_paths
);
