import type { Chain, EIP1193Provider } from 'viem';

import { expect, it, vi } from 'vitest';

import sendInjectedTransaction from './sendInjectedTransaction';

const address = '0x1111111111111111111111111111111111111111';
const transaction = { to: '0x2222222222222222222222222222222222222222', data: '0x1234', value: '0xa' } as const;
const hash = '0x' + '1'.repeat(64);
const chain: Chain = {
  id: 125,
  name: 'Test',
  nativeCurrency: { decimals: 18, name: 'Test', symbol: 'TEST' },
  rpcUrls: { 'default': { http: [ '/rpc' ] } },
  blockExplorers: { 'default': { name: 'Explorer', url: '/explorer' } },
};

function setup(mode: string) {
  let chainId = mode.startsWith('switch') ? '0x1' : '0x7d';
  let added = false;
  const request = vi.fn(async({ method }: { method: string; params?: Array<unknown> }) => {
    switch (method) {
      case 'eth_chainId':
        return chainId;
      case 'eth_accounts':
        return mode === 'changed account' ? [ transaction.to ] : [ address ];
      case 'wallet_switchEthereumChain':
        if (mode === 'switch refused') throw { code: 4001 };
        if (mode === 'switch failed') throw new Error();
        if (!added && mode === 'switch unknown') throw { code: 4902 };
        if (mode !== 'switch ignored') chainId = '0x7d';
        return null;
      case 'wallet_addEthereumChain':
        added = true;
        return null;
      case 'eth_estimateGas':
        if (mode === 'reverted') throw new Error('execution reverted');
        if (mode === 'changed chain') chainId = '0x1';
        return '0x5208';
      case 'eth_sendTransaction':
        if (mode === 'declined') throw { code: 4001 };
        return hash;
      default:
        throw new Error(method);
    }
  });
  const provider = { request } as unknown as EIP1193Provider;
  const send = () => sendInjectedTransaction({ provider, address, chainId: Number(chainId), isCurrent: () => true }, chain, transaction);
  const methods = () => request.mock.calls.map(([ call ]) => call.method);
  return { request, methods, send };
}

it.each([ 'correct', 'switch', 'switch unknown' ])('checks chain and estimates before sending once on %s', async(mode) => {
  const { request, methods, send } = setup(mode);
  await expect(send()).resolves.toBe(hash);
  expect(methods().filter(method => method === 'eth_sendTransaction')).toHaveLength(1);
  expect(methods().includes('wallet_switchEthereumChain')).toBe(mode !== 'correct');
  expect(methods().includes('wallet_addEthereumChain')).toBe(mode === 'switch unknown');
  if (mode === 'switch unknown') {
    expect(request).toHaveBeenCalledWith({ method: 'wallet_addEthereumChain', params: [ {
      chainId: '0x7d', chainName: chain.name, rpcUrls: [ '/rpc' ], blockExplorerUrls: [ '/explorer' ], nativeCurrency: chain.nativeCurrency,
    } ] });
  }
  expect(methods().slice(-4)).toEqual([ 'eth_estimateGas', 'eth_accounts', 'eth_chainId', 'eth_sendTransaction' ]);
  expect(request).toHaveBeenLastCalledWith({
    method: 'eth_sendTransaction',
    params: [ { ...transaction, from: address, gas: '0x5208', chainId: '0x7d' } ],
  });
});

it.each([ 'switch refused', 'switch failed', 'switch ignored', 'changed chain', 'changed account', 'reverted' ])('sends nothing on %s', async(mode) => {
  const { methods, send } = setup(mode);
  await expect(send()).rejects.toThrow();
  expect(methods()).not.toContain('eth_sendTransaction');
});

it('reports a refused write without retrying', async() => {
  const { methods, send } = setup('declined');
  await expect(send()).rejects.toThrow(/declined/);
  expect(methods().filter(method => method === 'eth_sendTransaction')).toHaveLength(1);
});
