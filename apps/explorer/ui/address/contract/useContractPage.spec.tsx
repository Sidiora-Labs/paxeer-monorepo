// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import type { SmartContract } from 'types/api/contract';

import useQueryClientConfig from 'lib/api/useQueryClientConfig';
import { contract, hash } from 'mocks/address/address';
import { verified, withTwinAddress } from 'mocks/contract/info';
import Address from 'ui/pages/Address';
import { addressDetailFixtures } from 'ui/pages/LivePageConsumers.fixtures';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());
vi.mock('ui/shared/monaco/CodeEditor', () => ({
  'default': ({ data }: { data: Array<{ source_code: string }> }) => <pre>{ data[0].source_code }</pre>,
}));

const replacement = '0x1111111111111111111111111111111111111111';
const runtime = '0x63da9d2e3160e01b60005273' + replacement.slice(2) + '60045260246000fd';
const retired = { ...withTwinAddress, deployed_bytecode: runtime, is_changed_bytecode: null };
const notice = 'This contract was retired by the network';
const source = 'contract Example {}';

const Page = () => (
  <QueryClientProvider client={ useQueryClientConfig() }>
    <Address/>
  </QueryClientProvider>
);

function openPage(data: SmartContract, tab = 'contract', firstStatus = 200) {
  routerState.pathname = '/address/[hash]';
  routerState.query = { hash, tab };
  const calls = { contract: 0, rpc: 0 };
  fetchMock.resetMocks();
  fetchMock.mockResponse(async(request) => {
    const path = new URL(request.url).pathname;
    const json = (body: unknown, status = 200) => ({ body: JSON.stringify(body), status, headers: { 'Content-Type': 'application/json' } });
    if (path === '/api/eth-rpc') {
      calls.rpc++;
      return json({ result: runtime });
    }
    if (path.startsWith('/api/v2/smart-contracts/')) {
      calls.contract++;
      return calls.contract === 1 && firstStatus !== 200 ? json({}, firstStatus) : json(data);
    }
    if (path === `/api/v2/addresses/${ hash }`) {
      return json({ ...contract, name: null, proxy_type: 'eip1967', is_verified: data.is_verified });
    }
    return json(addressDetailFixtures.get(path) ?? {});
  });
  const { container } = render(<Page/>);
  return { container, calls };
}

it.each([ 'contract', 'read_write_contract' ])('shows the stored retirement and replacement on %s', async(tab) => {
  const { container, calls } = openPage(retired, tab);
  await waitFor(() => expect(container.textContent?.includes(notice)).toBe(true), { timeout: 10000 });
  expect(container.querySelector(`a[href*="/address/${ replacement }"]`)).toBeTruthy();
  expect(container.textContent).not.toMatch(/proxy smart-contract|Read\/Write proxy|same code as|bytecode has been changed/i);
  expect(calls.rpc).toBe(0);
});

it('omits the proxy tag, implementation and twin from the retired summary', async() => {
  const { container, calls } = openPage(retired, 'txs');
  await waitFor(() => expect(calls.contract).toBe(1));
  await waitFor(() => expect(container.querySelector('[data-address-details]')?.textContent).toContain('More Info'));
  expect(container.textContent).not.toMatch(/\bProxy\b|Implementation|same code as/i);
  expect(calls.rpc).toBe(0);
});

it('renders verified source after a transient failure without remounting', async() => {
  const { container, calls } = openPage({ ...verified, source_code: source }, 'contract', 503);
  await waitFor(() => expect(container.textContent?.includes(source)).toBe(true), { timeout: 10000 });
  expect(calls.contract).toBe(2);
});

it('keeps the proxy detection and implementation for ordinary proxy code', async() => {
  const { container, calls } = openPage({ ...verified, source_code: source });
  await waitFor(() => expect(container.textContent).toContain(source), { timeout: 10000 });
  for (const file of [ 'loader.js', 'editor/editor.main.js' ]) {
    const links = document.head.querySelectorAll(`link[rel="preload"][href$="/static/monaco/0.52.2/vs/${ file }"]`);
    expect(links).toHaveLength(1);
    expect((links[0] as HTMLLinkElement).as).toBe('script');
    expect(new URL((links[0] as HTMLLinkElement).href).origin).toBe(window.location.origin);
  }
  expect(container.textContent).toContain('This proxy smart-contract is detected');
  expect(container.textContent).toContain('Implementation');
  expect(calls.rpc).toBe(0);
});

it('keeps the twin for ordinary unverified code', async() => {
  const { container, calls } = openPage(withTwinAddress);
  await waitFor(() => expect(container.textContent).toContain('same code as'), { timeout: 10000 });
  expect(container.textContent).not.toContain(notice);
  expect(calls.rpc).toBe(0);
});

it('shares one code read for a changed verified contract', async() => {
  const { container, calls } = openPage({ ...verified, is_changed_bytecode: true });
  await waitFor(() => expect(container.textContent).toContain(notice), { timeout: 10000 });
  expect(calls.rpc).toBe(1);
});
