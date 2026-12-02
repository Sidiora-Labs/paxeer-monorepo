import { expect, test } from 'vitest';
import { PAXEER_CONFIG } from './constants';
import { explorerUrl } from './security/navigation';
import {
  VIRTUAL_CHAIN_ID_BASE,
  isVirtualChainId,
  networkForChainId,
  rootNetwork,
  virtualNetwork,
} from './networks';

function networks_derive_urls_and_validate_ids() {
  const first = virtualNetwork(125000001, 'First virtual chain');
  expect(first).toEqual({
    chainId: 125000001,
    name: 'First virtual chain',
    kind: 'virtual',
    rpcUrl: `${PAXEER_CONFIG.rpcUrl.replace(/\/+$/, '')}/chain/1`,
    explorerUrl: `${PAXEER_CONFIG.explorerBase.replace(/\/+$/, '')}/chains/1`,
  });
  const maximum = VIRTUAL_CHAIN_ID_BASE + 4294967295;
  expect(isVirtualChainId(VIRTUAL_CHAIN_ID_BASE)).toBe(false);
  expect(isVirtualChainId(VIRTUAL_CHAIN_ID_BASE + 1)).toBe(true);
  expect(isVirtualChainId(maximum)).toBe(true);
  expect(virtualNetwork(maximum, 'Last chain').rpcUrl).toBe(
    `${PAXEER_CONFIG.rpcUrl.replace(/\/+$/, '')}/chain/4294967295`
  );
  for (const id of [
    PAXEER_CONFIG.chainId,
    VIRTUAL_CHAIN_ID_BASE,
    maximum + 1,
    125000001.5,
    NaN,
    Infinity,
    -1,
  ]) {
    expect(isVirtualChainId(id)).toBe(false);
    expect(() => virtualNetwork(id, 'Invalid chain')).toThrow(TypeError);
  }
  expect(() => virtualNetwork(first.chainId, '   ')).toThrow(TypeError);
  expect(() => virtualNetwork(first.chainId, 'x'.repeat(81))).toThrow(TypeError);
  expect(rootNetwork()).toEqual({
    chainId: PAXEER_CONFIG.chainId,
    name: 'Paxeer',
    rpcUrl: PAXEER_CONFIG.rpcUrl,
    explorerUrl: PAXEER_CONFIG.explorerBase,
    kind: 'root',
  });
  expect(networkForChainId(first.chainId, [first])).toEqual(first);
  expect(networkForChainId(first.chainId + 1, [first])).toEqual(rootNetwork());
  expect(networkForChainId(PAXEER_CONFIG.chainId, [first])).toEqual(rootNetwork());
  expect(networkForChainId(null, [first])).toEqual(rootNetwork());
  expect(networkForChainId(VIRTUAL_CHAIN_ID_BASE, [first])).toEqual(rootNetwork());
}

test(networks_derive_urls_and_validate_ids.name, networks_derive_urls_and_validate_ids);

function networks_explorer_links_use_the_links_network() {
  const network = virtualNetwork(VIRTUAL_CHAIN_ID_BASE + 7, 'Seventh chain');
  for (const path of ['/tx/0x1234', '/address/0x1234', '/token/0x1234']) {
    expect(explorerUrl(path, network)).toBe(`${network.explorerUrl}${path}`);
    expect(explorerUrl(path, rootNetwork())).toBe(`${PAXEER_CONFIG.explorerBase}${path}`);
    expect(explorerUrl(path, { ...network, explorerUrl: '' })).toBeNull();
  }
  expect(explorerUrl('', network)).toBe(`${network.explorerUrl}/`);
  expect(explorerUrl('/tx/0x1234', { ...network, explorerUrl: `${network.explorerUrl}/` })).toBe(
    `${network.explorerUrl}/tx/0x1234`
  );
}

test(
  networks_explorer_links_use_the_links_network.name,
  networks_explorer_links_use_the_links_network
);

function networks_saved_explorer_metadata_is_preserved() {
  const network = virtualNetwork(VIRTUAL_CHAIN_ID_BASE + 7, 'Seventh chain');
  for (const explorer of ['', 'https://paxscan.io/custom/seventh/']) {
    const saved = { ...network, explorerUrl: explorer };
    const selected = networkForChainId(saved.chainId, [saved]);
    expect(selected).toBe(saved);
    expect(explorerUrl('/tx/0x1234', selected)).toBe(
      explorer ? 'https://paxscan.io/custom/seventh/tx/0x1234' : null
    );
  }
}

test(
  networks_saved_explorer_metadata_is_preserved.name,
  networks_saved_explorer_metadata_is_preserved
);
