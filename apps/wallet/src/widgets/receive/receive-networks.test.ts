// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { rootNetwork, type Network } from '@/lib/networks';
import {
  copyAddress,
  custodyLabel,
  receiveNetworks,
  resolveReceiveNetwork,
  shareAddress,
} from './receiveNetworks';

const words = {
  custodyEmbedded: 'Managed wallet',
  custodyLocal: 'Self-custody wallet',
  custodyInjected: 'Browser wallet',
};
const ADDRESS = '0x0000000000000000000000000000000000000001';

function virtual(chainId: number): Network {
  return {
    chainId,
    name: `Chain ${chainId}`,
    rpcUrl: '',
    explorerUrl: '',
    kind: 'virtual',
  } as Network;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('receive networks', () => {
  test('with no saved network only the root network is listed, so the address page opens directly', () => {
    expect(receiveNetworks([])).toEqual([rootNetwork()]);
  });
  test('saved virtual networks follow the root once each', () => {
    const list = receiveNetworks([virtual(5000), virtual(5000), virtual(6000)]);
    expect(list.map((network) => network.chainId)).toEqual([rootNetwork().chainId, 5000, 6000]);
  });
});

describe('custody label', () => {
  test('each wallet kind has its own label and an unknown mode none', () => {
    expect(custodyLabel('embedded', words)).toBe('Managed wallet');
    expect(custodyLabel('local', words)).toBe('Self-custody wallet');
    expect(custodyLabel('injected', words)).toBe('Browser wallet');
    expect(custodyLabel(null, words)).toBeNull();
  });
});

describe('copy and share', () => {
  test('copy reports a refused clipboard', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyAddress(ADDRESS)).toBe(false);
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
  });
  test('share sends the plain address through the system sheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share, clipboard: { writeText: vi.fn() } });
    expect(await shareAddress(ADDRESS, 'Wallet Address')).toBe('shared');
    expect(share).toHaveBeenCalledWith({ title: 'Wallet Address', text: ADDRESS });
  });
  test('a dismissed share does not copy', async () => {
    const writeText = vi.fn();
    const abort = Object.assign(new Error('dismissed'), { name: 'AbortError' });
    vi.stubGlobal('navigator', {
      share: vi.fn().mockRejectedValue(abort),
      clipboard: { writeText },
    });
    expect(await shareAddress(ADDRESS, 'Wallet Address')).toBe('dismissed');
    expect(writeText).not.toHaveBeenCalled();
  });
  test('without a system sheet the address is copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await shareAddress(ADDRESS, 'Wallet Address')).toBe('copied');
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
  });
});

function receiveRoutesOnlyResolveSavedNetworks() {
  const networks = receiveNetworks([virtual(125000001)]);
  expect(resolveReceiveNetwork('qr/125', networks)).toEqual(rootNetwork());
  expect(resolveReceiveNetwork('qr/125000001', networks)).toEqual(networks[1]);
  for (const page of [
    'qr/999',
    'qr/NaN',
    'qr/Infinity',
    'qr/125/extra',
    'qr/',
    '',
    'qr/9007199254740992',
  ]) {
    expect(resolveReceiveNetwork(page, networks)).toBeUndefined();
  }
}

test(receiveRoutesOnlyResolveSavedNetworks.name, receiveRoutesOnlyResolveSavedNetworks);
